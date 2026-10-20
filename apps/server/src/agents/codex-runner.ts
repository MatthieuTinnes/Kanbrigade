import { Codex, type ThreadItem, type ThreadOptions } from '@openai/codex-sdk'
import { bundledCodexBin } from '../settings/settings-service.js'
import {
  firstLine,
  type AgentRunContext,
  type AgentRunner,
  type AgentRunResult,
} from './agent-runner.js'
import { MCP_SERVER_NAME, summarizeToolInput } from './tool-summary.js'

/**
 * Agent Codex piloté par le SDK TypeScript (mode asynchrone). Codex n'a pas
 * d'équivalent à `AskUserQuestion` : ses questions passent par l'outil MCP `ask_user`.
 */
export class CodexRunner implements AgentRunner {
  readonly kind = 'codex' as const

  async run(ctx: AgentRunContext): Promise<AgentRunResult> {
    const codex = new Codex({
      codexPathOverride: process.env.CODEX_PATH ?? bundledCodexBin(),
      config: {
        mcp_servers: {
          [MCP_SERVER_NAME]: { url: ctx.mcpUrl, tool_timeout_sec: 24 * 3600 },
        },
      },
    })
    const options: ThreadOptions = {
      workingDirectory: ctx.workdir,
      additionalDirectories: [ctx.repoDir],
      model: ctx.model || undefined,
      sandboxMode: ctx.run.role === 'spec' ? 'read-only' : 'workspace-write',
      approvalPolicy: 'never',
      // L'agent dev pousse sa branche et ouvre la PR.
      networkAccessEnabled: ctx.run.role === 'dev',
      skipGitRepoCheck: true,
    }
    const thread = ctx.resumeSessionId
      ? codex.resumeThread(ctx.resumeSessionId, options)
      : codex.startThread(options)

    // Le rôle est donné en tête du premier message ; une reprise l'a déjà dans son historique.
    const prompt = ctx.resumeSessionId ? ctx.prompt : `${ctx.systemPrompt}\n\n---\n\n${ctx.prompt}`
    const { events } = await thread.runStreamed(prompt, { signal: ctx.signal })
    let lastMessage = ''
    for await (const event of events) {
      switch (event.type) {
        case 'thread.started':
          ctx.setSessionId(event.thread_id)
          break
        case 'item.completed':
          lastMessage = this.#emitItem(ctx, event.item) ?? lastMessage
          break
        case 'turn.failed':
          throw new Error(event.error.message)
        case 'error':
          throw new Error(event.message)
      }
    }
    return { summary: firstLine(lastMessage) || 'Terminé' }
  }

  /** Publie un élément terminé dans le fil ; renvoie le texte d'un message de l'agent. */
  #emitItem(ctx: AgentRunContext, item: ThreadItem): string | undefined {
    switch (item.type) {
      case 'agent_message':
        if (item.text.trim()) ctx.emit('text', item.text.trim())
        return item.text
      case 'command_execution':
        ctx.emit('tool', summarizeToolInput('Bash', { command: item.command }), 'Bash')
        break
      case 'file_change':
        ctx.emit('tool', item.changes.map((c) => c.path.split('/').pop()).join(', '), 'Edit')
        break
      case 'mcp_tool_call':
        if (item.server === MCP_SERVER_NAME) {
          ctx.emit('mcp', summarizeToolInput(item.tool, item.arguments), item.tool)
        } else {
          ctx.emit(
            'tool',
            summarizeToolInput(item.tool, item.arguments),
            `${item.server}.${item.tool}`,
          )
        }
        break
      case 'web_search':
        ctx.emit('tool', item.query, 'WebSearch')
        break
      case 'error':
        ctx.emit('error', item.message)
        break
    }
    return undefined
  }
}
