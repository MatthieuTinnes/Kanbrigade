import type * as acp from '@agentclientprotocol/sdk'
import { AGENT_LABELS, type AgentRole, type HarnessId } from '@kanbrigade/shared'
import type { HarnessService } from '../harnesses/harness-service.js'
import { AcpSession, READ_KINDS } from './acp-session.js'
import {
  firstLine,
  type AgentRunContext,
  type AgentRunner,
  type AgentRunResult,
} from './agent-runner.js'
import { firstMessage, resumePrompt } from './prompts.js'

/**
 * Agent piloté par l'Agent Client Protocol : un processus ACP par exécution, quel
 * que soit le harnais. Les questions arrivent par `elicitation/create` (outil natif
 * du harnais) ou par l'outil MCP `ask_user`, dont la réponse est envoyée au tour suivant.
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
    if (!installed) throw new Error(`Le harnais ${AGENT_LABELS[this.kind]} n’est pas installé`)
    const session = await AcpSession.open(
      {
        harness: installed,
        cwd: ctx.workdir,
        additionalDirectories: [ctx.repoDir],
        env: ctx.env,
        mcpUrl: ctx.mcpUrl,
        model: ctx.model,
        resumeSessionId: ctx.resumeSessionId,
        allow: (toolCall) => isAllowed(ctx.run.role, toolCall),
        agentLabel: ctx.run.role,
      },
      ctx,
      ctx.signal,
    )
    try {
      // Le rôle est donné en tête du premier message ; une reprise l'a déjà dans son historique.
      let prompt = ctx.resumeSessionId ? ctx.prompt : firstMessage(ctx.systemPrompt, ctx.prompt)
      for (;;) {
        await session.prompt(prompt, ctx.signal)
        // Questions posées par `ask_user` pendant le tour : leurs réponses font le tour suivant.
        const answers = await ctx.deferredAnswers()
        if (!answers.length) break
        prompt = answers.map((a) => resumePrompt(a.question, a.answer, ctx.locale)).join('\n\n')
      }
      return { summary: firstLine(session.lastMessage) || 'Terminé', costUsd: session.costUsd }
    } finally {
      session.close()
    }
  }
}

/** Tout est accordé au dev ; spec et review ne modifient pas le dépôt. */
function isAllowed(role: AgentRole, toolCall: acp.ToolCallUpdate): boolean {
  if (role === 'dev') return true
  const kind = toolCall.kind ?? 'other'
  // La review lance les tests ; seule la spec n'exécute rien.
  if (role === 'review' && kind === 'execute') return true
  return READ_KINDS.has(kind)
}
