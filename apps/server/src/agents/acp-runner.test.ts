import {
  DEFAULT_GIT_SETTINGS,
  emptyMcpServer,
  type AgentRole,
  type AgentRun,
  type EffortLevel,
  type Locale,
  type McpServerConfig,
  type Project,
  type Ticket,
  type TokenUsage,
} from '@kanbrigade/shared'
import { describe, expect, it } from 'vitest'
import type { HarnessDefinition } from '../harnesses/catalog.js'
import type { HarnessService } from '../harnesses/harness-service.js'
import type * as acp from '@agentclientprotocol/sdk'
import { AcpRunner, isAllowed } from './acp-runner.js'
import type { AgentRunContext, AskInput } from './agent-runner.js'

const fixture = new URL('./fixtures/fake-acp-agent.mjs', import.meta.url).pathname

const definition: HarnessDefinition = {
  id: 'claude',
  packages: [],
  version: '0',
  acp: () => ({ command: process.execPath, args: [fixture] }),
  cli: () => 'fake',
  login: [],
  sync: () => ({ command: 'fake', args: [] }),
  skillDirs: [],
  syncTransports: [],
}
const harnesses = {
  installed: () => ({ definition, dir: process.cwd(), version: '0' }),
} as unknown as HarnessService

interface Recorded {
  events: { kind: string; text: string; tool?: string }[]
  questions: AskInput[]
  sessionId?: string
  costUsd?: number
  usages: TokenUsage[]
}

function context(
  role: AgentRole,
  prompt: string,
  options: {
    answers?: string[]
    deferred?: { question: string; answer: string }[]
    model?: string
    effort?: EffortLevel
    signal?: AbortSignal
    mcpServers?: McpServerConfig[]
    resumeSessionId?: string
    locale?: Locale
  } = {},
): [AgentRunContext, Recorded] {
  const recorded: Recorded = { events: [], questions: [], usages: [] }
  const answers = [...(options.answers ?? [])]
  let deferred = options.deferred ?? []
  const ctx: AgentRunContext = {
    run: { id: 'r1', role } as AgentRun,
    access: role === 'dev' ? 'write' : role === 'review' ? 'execute' : 'read',
    project: {} as Project,
    ticket: {} as Ticket,
    workdir: process.cwd(),
    repoDir: process.cwd(),
    env: {},
    prompt,
    systemPrompt: 'Tu es un agent de test.',
    mcpUrl: 'http://127.0.0.1:1/mcp/x',
    mcpServers: options.mcpServers ?? [],
    model: options.model,
    effort: options.effort,
    resumeSessionId: options.resumeSessionId,
    git: DEFAULT_GIT_SETTINGS,
    locale: options.locale ?? 'fr',
    signal: options.signal ?? new AbortController().signal,
    emit: (kind, text, tool) => recorded.events.push({ kind, text, tool }),
    setSessionId: (id) => (recorded.sessionId = id),
    setCost: (usd) => (recorded.costUsd = usd),
    addUsage: (usage) => recorded.usages.push(usage),
    ask: async (input) => {
      recorded.questions.push(input)
      return answers.shift() ?? 'Rouge'
    },
    deferredAnswers: async () => {
      const list = deferred
      deferred = []
      return list
    },
  }
  return [ctx, recorded]
}

const runner = new AcpRunner('claude', harnesses)

const jira: McpServerConfig = {
  ...emptyMcpServer(),
  name: 'jira',
  url: 'https://jira.example/mcp',
  headers: [{ name: 'Authorization', value: 'Bearer secret' }],
}
const sentry: McpServerConfig = {
  ...emptyMcpServer(),
  name: 'sentry',
  transport: 'sse',
  url: 'https://sentry.example/sse',
}
const playwright: McpServerConfig = {
  ...emptyMcpServer(),
  name: 'playwright',
  transport: 'stdio',
  command: 'npx',
  args: ['@playwright/mcp'],
  env: [{ name: 'DEBUG', value: '1' }],
}

/** Servers the fake harness received, read from its reply. */
function receivedServers(recorded: Recorded) {
  const reply = recorded.events.find((e) => e.text.startsWith('MCP '))
  return JSON.parse(reply!.text.slice('MCP '.length))
}

describe('AcpRunner', () => {
  it('relaie le fil, accorde l’écriture au dev et répond au formulaire de question', async () => {
    const [ctx, recorded] = context('dev', 'SCENARIO:dev', { answers: ['Bleu'] })
    const result = await runner.run(ctx)

    expect(recorded.sessionId).toBe('fake-session')
    expect(recorded.events).toEqual([
      { kind: 'text', text: 'Je lis le ticket.', tool: undefined },
      { kind: 'mcp', text: '{}', tool: 'get_ticket' },
      { kind: 'tool', text: 'hello.txt', tool: 'Edit' },
      {
        kind: 'text',
        text: 'Écriture accordée · formulaire {"action":"accept","content":{"question_0":"bleu"}}',
        tool: undefined,
      },
    ])
    expect(recorded.questions).toEqual([
      {
        question: 'Quelle couleur ?',
        header: 'Couleur',
        options: [
          { label: 'Rouge', description: undefined },
          { label: 'Bleu', description: undefined },
        ],
        multiSelect: false,
      },
    ])
    expect(result).toEqual({
      summary: expect.stringContaining('Écriture accordée'),
      report: expect.stringContaining('Écriture accordée'),
      costUsd: 0.25,
    })
    expect(recorded.costUsd).toBe(0.25)
    // The harness reports no usage: nothing is recorded.
    expect(recorded.usages).toEqual([])
  })

  it('reports the token usage of each turn', async () => {
    const [ctx, recorded] = context('dev', 'USAGE', {
      deferred: [{ question: 'Quel délai ?', answer: '30 jours' }],
    })
    await runner.run(ctx)
    expect(recorded.usages).toEqual([
      { input: 1000, output: 200, cacheRead: 5000, cacheWrite: 300, thought: 50 },
      { input: 500, output: 100 },
    ])
  })

  it('refuse l’écriture à la spec et met une réponse libre dans le champ libre', async () => {
    const [ctx, recorded] = context('spec', 'SCENARIO:spec', {
      answers: ['vert\n\nPrécisions : foncé'],
    })
    await runner.run(ctx)
    const texts = recorded.events.map((e) => e.text)
    expect(texts).toContain('Refusé à l’agent spec : Write hello.txt')
    expect(texts.at(-1)).toBe(
      'Écriture refusée · formulaire {"action":"accept","content":{"question_0_custom":"vert\\n\\nPrécisions : foncé"}}',
    )
  })

  it('writes its statuses in the language of the run', async () => {
    const [ctx, recorded] = context('spec', 'SCENARIO:spec', { locale: 'en' })
    await runner.run(ctx)
    expect(recorded.events.map((e) => e.text)).toContain(
      'Refused to the spec agent: Write hello.txt',
    )
  })

  it('envoie les réponses différées de ask_user au tour suivant', async () => {
    const [ctx, recorded] = context('dev', 'Bonjour', {
      deferred: [{ question: 'Quel délai ?', answer: '30 jours' }],
    })
    await runner.run(ctx)
    const texts = recorded.events.filter((e) => e.kind === 'text').map((e) => e.text)
    expect(texts).toHaveLength(2)
    expect(texts[0]).toContain('Tu es un agent de test.\n\n---\n\nBonjour')
    expect(texts[1]).toBe(
      "Reçu : Réponse de l'utilisateur à ta question « Quel délai ? » : 30 jours\nReprends là où tu t'étais arrêté.",
    )
  })

  it('gives the external MCP servers and skips a transport the harness does not support', async () => {
    const [ctx, recorded] = context('dev', 'SCENARIO:mcp', {
      mcpServers: [jira, sentry, playwright],
    })
    await runner.run(ctx)
    expect(receivedServers(recorded)).toEqual([
      { type: 'http', name: 'kanbrigade', url: 'http://127.0.0.1:1/mcp/x', headers: [] },
      {
        type: 'http',
        name: 'jira',
        url: 'https://jira.example/mcp',
        headers: [{ name: 'Authorization', value: 'Bearer secret' }],
      },
      {
        name: 'playwright',
        command: 'npx',
        args: ['@playwright/mcp'],
        env: [{ name: 'DEBUG', value: '1' }],
      },
    ])
    expect(recorded.events).toContainEqual({
      kind: 'status',
      text: 'Serveur MCP sentry ignoré : ce harnais ne gère pas le transport sse',
      tool: undefined,
    })
  })

  it('sets the effort after the model, among the levels of that model', async () => {
    const [ctx, recorded] = context('spec', 'SCENARIO:config', { model: 'grand', effort: 'high' })
    await runner.run(ctx)
    expect(recorded.events.map((e) => e.text)).toContain('CONFIG grand high')
    expect(recorded.events.filter((e) => e.kind === 'status')).toEqual([])
  })

  it('skips an effort the model does not offer', async () => {
    const [ctx, recorded] = context('spec', 'SCENARIO:config', { effort: 'high' })
    await runner.run(ctx)
    expect(recorded.events.map((e) => e.text)).toContain('CONFIG petit default')
    expect(recorded.events).toContainEqual({
      kind: 'status',
      text: 'Ce modèle ne propose pas l’effort high : effort par défaut du modèle',
      tool: undefined,
    })
  })

  it('gives the MCP servers again to a resumed session', async () => {
    const [ctx, recorded] = context('dev', 'SCENARIO:mcp', {
      mcpServers: [jira],
      resumeSessionId: 'fake-session',
    })
    await runner.run(ctx)
    expect(receivedServers(recorded).map((s: { name: string }) => s.name)).toEqual([
      'kanbrigade',
      'jira',
    ])
  })

  it('refuses the tools of an untrusted external server to the spec', async () => {
    const [ctx, recorded] = context('spec', 'SCENARIO:external', { mcpServers: [jira] })
    await runner.run(ctx)
    const texts = recorded.events.map((e) => e.text)
    expect(texts).toContain('Refusé à l’agent spec : mcp__jira__create_issue')
    expect(texts.at(-1)).toBe('Jira refusé')
  })

  it('allows the tools of a trusted external server to the review and of any server to dev', async () => {
    const trusted = { ...jira, trustedReadOnly: true }
    for (const [role, server] of [
      ['review', trusted],
      ['dev', jira],
    ] as const) {
      const [ctx, recorded] = context(role, 'SCENARIO:external', { mcpServers: [server] })
      await runner.run(ctx)
      expect(recorded.events.at(-1)?.text).toBe('Jira accordé')
    }
  })

  it('annule le tour en cours quand l’exécution est arrêtée', async () => {
    const controller = new AbortController()
    const [ctx] = context('dev', 'SCENARIO:slow', { signal: controller.signal })
    setTimeout(() => controller.abort(), 300)
    await expect(runner.run(ctx)).rejects.toThrow()
  })
})

describe('isAllowed', () => {
  const call = (kind: acp.ToolKind, toolName?: string): acp.ToolCallUpdate => ({
    toolCallId: '1',
    kind,
    title: toolName ?? kind,
    ...(toolName && { _meta: { claudeCode: { toolName } } }),
  })

  it('gives the read-only profiles the reading tools, questions and skills only', () => {
    for (const access of ['read', 'execute'] as const) {
      expect(isAllowed(access, call('read'))).toBe(true)
      expect(isAllowed(access, call('search'))).toBe(true)
      expect(isAllowed(access, call('other', 'AskUserQuestion'))).toBe(true)
      expect(isAllowed(access, call('other', 'Skill'))).toBe(true)
      expect(isAllowed(access, call('edit'))).toBe(false)
      // Writes a notebook, under the kind of any tool.
      expect(isAllowed(access, call('other', 'NotebookEdit'))).toBe(false)
      // An MCP tool whose server was not recognized from its name.
      expect(isAllowed(access, call('other', 'acme.create_issue'))).toBe(false)
      expect(isAllowed(access, { toolCallId: '1' })).toBe(false)
    }
    expect(isAllowed('execute', call('execute'))).toBe(true)
    expect(isAllowed('read', call('execute'))).toBe(false)
    expect(isAllowed('write', call('other', 'NotebookEdit'))).toBe(true)
  })
})
