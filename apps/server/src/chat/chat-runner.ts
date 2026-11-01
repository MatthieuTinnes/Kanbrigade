import { AGENT_LABELS, type HarnessId, type McpServerConfig } from '@kanbrigade/shared'
import { AcpSession, READ_KINDS, type AcpSessionContext } from '../agents/acp-session.js'
import type { HarnessService } from '../harnesses/harness-service.js'

export interface ChatAgentContext extends AcpSessionContext {
  agent: HarnessId
  /** Up-to-date copy of the project's code. */
  cwd: string
  /** Copies of the code of the other projects cited. */
  additionalDirectories: string[]
  env: Record<string, string>
  /** URL of the platform MCP server, specific to the conversation. */
  mcpUrl: string
  /** External MCP servers the project enables for the chat agent. */
  mcpServers: McpServerConfig[]
  model?: string
  /** Session of the agent to resume. */
  resumeSessionId?: string
}

/** A live chat agent: one process, one turn per message of the user. */
export interface ChatAgentSession {
  prompt(text: string, signal: AbortSignal): Promise<void>
  close(): void
}

/** Starts chat agents; replaced by a fake in the tests. */
export interface ChatRunner {
  isReady(agent: HarnessId): boolean
  open(ctx: ChatAgentContext, signal: AbortSignal): Promise<ChatAgentSession>
}

/** Chat agent over the Agent Client Protocol: it reads the repository and modifies nothing. */
export class AcpChatRunner implements ChatRunner {
  constructor(private readonly harnesses: Pick<HarnessService, 'installed'>) {}

  isReady(agent: HarnessId): boolean {
    return this.harnesses.installed(agent) !== undefined
  }

  async open(ctx: ChatAgentContext, signal: AbortSignal): Promise<ChatAgentSession> {
    const installed = this.harnesses.installed(ctx.agent)
    if (!installed) throw new Error(`Le harnais ${AGENT_LABELS[ctx.agent]} n’est pas installé`)
    const session = await AcpSession.open(
      {
        harness: installed,
        cwd: ctx.cwd,
        additionalDirectories: ctx.additionalDirectories,
        env: ctx.env,
        mcpUrl: ctx.mcpUrl,
        mcpServers: ctx.mcpServers,
        model: ctx.model,
        resumeSessionId: ctx.resumeSessionId,
        // Read only: the tools of an external server only if it is trusted.
        allow: (toolCall, server) =>
          server ? server.trustedReadOnly : READ_KINDS.has(toolCall.kind ?? 'other'),
        agentLabel: 'de discussion',
      },
      ctx,
      signal,
    )
    return {
      prompt: async (text, turnSignal) => void (await session.prompt(text, turnSignal)),
      close: () => session.close(),
    }
  }
}
