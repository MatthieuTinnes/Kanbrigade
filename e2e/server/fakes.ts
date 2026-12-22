import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { AgentRunContext, AgentRunner } from '@kanbrigade/server/src/agents/agent-runner.js'
import type { ForgeConnector } from '@kanbrigade/server/src/forges/forge-service.js'
import type { ForgeClient, PullRequestInfo } from '@kanbrigade/server/src/forges/forge-client.js'
import { MemoryForge } from '@kanbrigade/server/src/forges/memory-forge.js'
import type { CiCheck } from '@kanbrigade/shared'
import type {
  ChatAgentContext,
  ChatAgentSession,
  ChatRunner,
} from '@kanbrigade/server/src/chat/chat-runner.js'

/** Calls a tool of a platform MCP server (a run's or a conversation's), as a harness would. */
async function callTool(mcpUrl: string, name: string, args: Record<string, unknown>) {
  const client = new Client({ name: 'e2e-fake-agent', version: '0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl)))
  try {
    const result = await client.callTool({ name, arguments: args })
    const [first] = result.content as { text: string }[]
    if (result.isError) throw new Error(first?.text ?? `${name} failed`)
    return first?.text ?? ''
  } finally {
    await client.close()
  }
}

/** Resolves when `signal` aborts, never otherwise. */
function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(new Error('aborted'))
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
  })
}

/**
 * Scripted coding agent. Its behavior depends on markers in the ticket's title, so that a test
 * picks the scenario it plays:
 * - `[ask]`: asks the user a question and reports the answer;
 * - `[fail]`: fails;
 * - `[slow]`: works until it is cancelled;
 * - `[block]`: the review agent leaves a blocking remark (the ticket goes back to dev).
 * Otherwise each profile does its job: spec rewrites the body, dev commits a file, review
 * approves.
 */
export class FakeAgentRunner implements AgentRunner {
  readonly kind = 'claude' as const

  async run(ctx: AgentRunContext) {
    const { run, ticket } = ctx
    if (!ticket) return this.#automation(ctx)
    const marker = (name: string) => ticket.title.includes(`[${name}]`)
    ctx.setSessionId(`fake-session-${run.id}`)
    ctx.emit('text', `Reading ticket #${ticket.id}: ${ticket.title}`)
    // The prompt carries the user's instructions: the tests read it in the thread.
    ctx.emit('text', `Prompt: ${ctx.prompt}`)
    ctx.emit('tool', 'Read README.md', 'Read')
    ctx.addUsage({ input: 1200, output: 300, cacheRead: 4000 })
    ctx.setCost(0.05)

    if (marker('slow')) await aborted(ctx.signal)
    if (marker('fail')) throw new Error('Fake agent failure')

    let answer: string | undefined
    if (marker('ask')) {
      answer = await ctx.ask({
        question: 'Which storage should the feature use?',
        options: [
          { label: 'SQLite', description: 'Local database' },
          { label: 'Files', description: 'Plain files' },
        ],
        multiSelect: false,
      })
      ctx.emit('text', `Answer received: ${answer}`)
    }

    if (ctx.access === 'write') {
      // The dev agent: one commit on the ticket's branch.
      const file = `feature-${ticket.id}.md`
      writeFileSync(
        join(ctx.workdir, file),
        `# ${ticket.title}\n\nImplemented by the fake agent.\n`,
      )
      const git = (...args: string[]) =>
        execFileSync('git', args, { cwd: ctx.workdir, env: { ...process.env, ...ctx.env } })
      git('add', file)
      git(
        '-c',
        'user.name=Fake Agent',
        '-c',
        'user.email=agent@example.com',
        'commit',
        '-q',
        '-m',
        `feat: implement ticket ${ticket.id}`,
      )
      ctx.emit('tool', `Write ${file}`, 'Write')
    } else if (run.role === 'spec') {
      await callTool(ctx.mcpUrl, 'update_ticket', {
        body: `${ticket.body}\n\n## Spec\n\nWritten by the fake spec agent.${answer ? `\n\nStorage: ${answer}` : ''}`,
      })
      ctx.emit('mcp', 'Spec written', 'update_ticket')
    } else if (run.role === 'review') {
      const blocking = marker('block')
      await callTool(ctx.mcpUrl, 'submit_review', {
        summary: blocking ? 'Changes requested.' : 'Looks good to me.',
        remarks: blocking
          ? [{ level: 'bloquant', file: `feature-${ticket.id}.md`, text: 'Missing tests.' }]
          : [{ level: 'suggestion', text: 'Consider adding a changelog entry.' }],
      })
      ctx.emit('mcp', 'Review submitted', 'submit_review')
    }
    ctx.emit('text', 'Done.')
    return { summary: `Fake ${run.role} agent finished${answer ? ` (${answer})` : ''}.` }
  }

  /** Launched by an automation, without a ticket: a review, or a report and the tickets it may create. */
  async #automation(ctx: AgentRunContext) {
    const { automation } = ctx.run
    ctx.setSessionId(`fake-session-${ctx.run.id}`)
    ctx.emit('text', `Prompt: ${ctx.prompt}`)
    if (automation?.output === 'review') {
      await callTool(ctx.mcpUrl, 'submit_review', {
        summary: 'Reviewed by the fake agent.',
        remarks: [{ level: 'suggestion', text: 'Rename the helper.' }],
      })
      return { summary: 'Review done.' }
    }
    if (automation?.tickets && ctx.prompt.includes('[find]')) {
      await callTool(ctx.mcpUrl, 'create_ticket', {
        title: 'Outdated dependency',
        body: 'Found by the fake agent.',
      })
    }
    return { summary: 'Audit done.', report: '## Audit\n\nEverything was examined.' }
  }
}

/**
 * Scripted chat agent. Kanbrigade adds context to the user's message, so it reacts to markers
 * of the message only:
 * - `[create: <title>]`: creates a ticket through the conversation's MCP server;
 * - `[ask]`: asks the user a question;
 * - `[slow]`: answers once stopped;
 * otherwise it answers with a fixed text.
 */
export class FakeChatRunner implements ChatRunner {
  isReady() {
    return true
  }

  async open(ctx: ChatAgentContext): Promise<ChatAgentSession> {
    ctx.setSessionId(`fake-chat-${Date.now()}`)
    return {
      prompt: async (text, signal) => {
        const create = /\[create: ([^\]]+)\]/.exec(text)
        if (create) {
          const result = await callTool(ctx.mcpUrl, 'create_ticket', {
            title: create[1]!.trim(),
            body: 'Created by the fake chat agent.',
          })
          ctx.emit('text', result)
        } else if (text.includes('[automate]')) {
          const result = await callTool(ctx.mcpUrl, 'create_automation', {
            name: 'Weekly audit',
            trigger: { type: 'schedule' },
            action: { type: 'agent', instructions: 'Audit the dependencies.' },
          })
          ctx.emit('text', result)
        } else if (text.includes('[ask]')) {
          const answer = await ctx.ask({
            question: 'Should the ticket be split?',
            options: [{ label: 'Yes' }, { label: 'No' }],
            multiSelect: false,
          })
          ctx.emit('text', `You answered: ${answer}`)
        } else if (text.includes('[slow]')) {
          await aborted(signal)
        } else {
          ctx.addUsage?.({ input: 100, output: 20 })
          ctx.setCost(0.01)
          ctx.emit('text', 'Hello from the fake chat agent.')
        }
      },
      close: () => undefined,
    }
  }
}

/** A pull request of the fake forge, as a test sets it up through `PUT /e2e/forge/pulls`. */
export interface FakePull {
  branch: string
  number: number
  state: PullRequestInfo['state']
  checks: CiCheck[]
}

/**
 * Fake GitHub: the pull requests and their CI are those the tests declare, by branch. The
 * projects reach it from a `https://github.com/e2e/<repo>` URL, which git rewrites to a
 * fixture repository (`server/main.ts`).
 */
export class FakeForges {
  readonly #pulls = new Map<string, FakePull>()
  /** What the automations read and write, by repository. */
  readonly #memory = new Map<string, MemoryForge>()

  set(pull: FakePull) {
    this.#pulls.set(pull.branch, pull)
  }

  /** The repository as the automations see it: `https://github.com/e2e/<repo>`. */
  repository(url: string): MemoryForge {
    const known = this.#memory.get(url) ?? new MemoryForge(url)
    this.#memory.set(url, known)
    return known
  }

  readonly connect: ForgeConnector = async (target) => {
    const info = (pull: FakePull): PullRequestInfo => ({
      number: pull.number,
      url: `https://${target.host}/${target.path}/pull/${pull.number}`,
      state: pull.state,
      draft: false,
      title: `PR of ${pull.branch}`,
      headSha: `sha-${pull.number}-${pull.checks.map((c) => c.state).join('-')}`,
      author: 'e2e',
      headBranch: pull.branch,
      baseBranch: 'main',
      labels: [],
      body: '',
      sameRepo: true,
      createdAt: new Date(0).toISOString(),
    })
    const byNumber = (number: number) => [...this.#pulls.values()].find((p) => p.number === number)
    // The pull requests of the tickets come from `set`, everything else from the memory forge.
    const memory = this.repository(`https://${target.host}/${target.path}`)
    const tickets: Partial<ForgeClient> = {
      findPullRequest: async (branch) => {
        const pull = this.#pulls.get(branch)
        return pull ? info(pull) : memory.findPullRequest(branch)
      },
      getPullRequest: async (number) => {
        const pull = byNumber(number)
        return pull ? info(pull) : memory.getPullRequest(number)
      },
      checks: async (pr) => byNumber(pr.number)?.checks ?? memory.checks(pr),
    }
    return new Proxy(memory, {
      get: (forge, key) => {
        if (key in tickets) return tickets[key as keyof ForgeClient]
        // Bound to the forge: its private fields are not the proxy's.
        const value: unknown = Reflect.get(forge, key)
        return typeof value === 'function' ? value.bind(forge) : value
      },
    })
  }
}
