import type * as acp from '@agentclientprotocol/sdk'
import {
  AGENT_LABELS,
  type HarnessId,
  type McpServerConfig,
  type RepoAccess,
} from '@kanbrigade/shared'
import type { HarnessService } from '../harnesses/harness-service.js'
import { AcpSession, isReadOnlyTool } from './acp-session.js'
import {
  firstLine,
  type AgentRunContext,
  type AgentRunner,
  type AgentRunResult,
} from './agent-runner.js'
import { firstMessage, resumePrompt } from './prompts.js'
import { threadTexts } from './thread-texts.js'

/**
 * Agent driven over the Agent Client Protocol: one ACP process per run, whatever the
 * harness. Questions come through `elicitation/create` (the harness's native tool) or
 * through the `ask_user` MCP tool, whose answer is sent on the next turn.
 */
export class AcpRunner implements AgentRunner {
  constructor(
    readonly kind: HarnessId,
    private readonly harnesses: HarnessService,
  ) {}

  isReady(): boolean {
    return this.harnesses.installed(this.kind) !== undefined
  }

  async run(ctx: AgentRunContext): Promise<AgentRunResult> {
    const installed = this.harnesses.installed(this.kind)
    const texts = threadTexts(ctx.locale)
    if (!installed) throw new Error(texts.harnessNotInstalled(AGENT_LABELS[this.kind]))
    const session = await AcpSession.open(
      {
        harness: installed,
        cwd: ctx.workdir,
        additionalDirectories: [ctx.repoDir],
        env: ctx.env,
        mcpUrl: ctx.mcpUrl,
        mcpServers: ctx.mcpServers,
        model: ctx.model,
        effort: ctx.effort,
        resumeSessionId: ctx.resumeSessionId,
        allow: (toolCall, server) => isAllowed(ctx.access, toolCall, server),
        agentLabel: ctx.run.role,
        locale: ctx.locale,
      },
      ctx,
      ctx.signal,
    )
    try {
      // The role heads the first message; a resumed session already has it in its history.
      let prompt = ctx.resumeSessionId ? ctx.prompt : firstMessage(ctx.systemPrompt, ctx.prompt)
      for (;;) {
        await session.prompt(prompt, ctx.signal)
        // Questions asked through `ask_user` during the turn: their answers make the next turn.
        const answers = await ctx.deferredAnswers()
        if (!answers.length) break
        prompt = answers.map((a) => resumePrompt(a.question, a.answer, ctx.locale)).join('\n\n')
      }
      return {
        summary: firstLine(session.lastMessage) || texts.done,
        report: session.lastMessage.trim(),
        costUsd: session.costUsd,
      }
    } finally {
      session.close()
    }
  }
}

/**
 * Everything is granted to the profiles that write; the others do not modify the repository,
 * and only get the tools of the external MCP servers trusted for the read-only roles.
 */
export function isAllowed(
  access: RepoAccess,
  toolCall: acp.ToolCallUpdate,
  server?: McpServerConfig,
): boolean {
  if (access === 'write') return true
  if (server) return server.trustedReadOnly
  // A review runs the tests; a read-only profile runs nothing.
  if (access === 'execute' && toolCall.kind === 'execute') return true
  return isReadOnlyTool(toolCall)
}
