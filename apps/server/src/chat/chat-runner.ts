import {
  AGENT_LABELS,
  type EffortLevel,
  type HarnessId,
  type Locale,
  type McpServerConfig,
} from '@kanbrigade/shared'
import { AcpSession, isReadOnlyTool, type AcpSessionContext } from '../agents/acp-session.js'
import { threadTexts } from '../agents/thread-texts.js'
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
  /** Reasoning effort; absent: the model's default. */
  effort?: EffortLevel
  /** Session of the agent to resume. */
  resumeSessionId?: string
  /** Language of what the session writes in the thread. */
  locale: Locale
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
    const texts = threadTexts(ctx.locale)
    if (!installed) throw new Error(texts.harnessNotInstalled(AGENT_LABELS[ctx.agent]))
    const session = await AcpSession.open(
      {
        harness: installed,
        cwd: ctx.cwd,
        additionalDirectories: ctx.additionalDirectories,
        env: ctx.env,
        mcpUrl: ctx.mcpUrl,
        mcpServers: ctx.mcpServers,
        model: ctx.model,
        effort: ctx.effort,
        resumeSessionId: ctx.resumeSessionId,
        // Read only: the tools of an external server only if it is trusted.
        allow: (toolCall, server) => (server ? server.trustedReadOnly : isReadOnlyTool(toolCall)),
        agentLabel: texts.chatAgent,
        locale: ctx.locale,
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
