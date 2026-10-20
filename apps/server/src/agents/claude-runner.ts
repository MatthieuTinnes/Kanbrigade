import { query, type CanUseTool, type PermissionResult } from '@anthropic-ai/claude-agent-sdk'
import {
  firstLine,
  type AgentRunContext,
  type AgentRunner,
  type AgentRunResult,
} from './agent-runner.js'
import { MCP_SERVER_NAME, platformToolName, summarizeToolInput } from './tool-summary.js'

/** Outils intégrés autorisés par rôle ; `undefined` = tous ceux de Claude Code. */
const TOOLS = {
  spec: ['Read', 'Glob', 'Grep', 'AskUserQuestion'],
  dev: undefined,
  review: ['Read', 'Glob', 'Grep', 'Bash', 'AskUserQuestion'],
} as const

const WRITE_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit'])

interface AskUserQuestionInput {
  questions: {
    question: string
    header?: string
    options: { label: string; description?: string }[]
    multiSelect?: boolean
  }[]
}

/** Agent Claude piloté par le Claude Agent SDK (mode asynchrone). */
export class ClaudeRunner implements AgentRunner {
  readonly kind = 'claude' as const

  async run(ctx: AgentRunContext): Promise<AgentRunResult> {
    const { role } = ctx.run
    const abortController = new AbortController()
    if (ctx.signal.aborted) abortController.abort()
    ctx.signal.addEventListener('abort', () => abortController.abort(), { once: true })

    // Toutes les demandes d'autorisation passent ici : les questions de l'agent
    // remontent à l'utilisateur, le reste est accordé selon le rôle.
    const canUseTool: CanUseTool = async (toolName, input): Promise<PermissionResult> => {
      if (toolName === 'AskUserQuestion') {
        const { questions } = input as unknown as AskUserQuestionInput
        const answers: Record<string, string> = {}
        for (const q of questions) {
          answers[q.question] = await ctx.ask({
            question: q.question,
            header: q.header,
            options: q.options,
            multiSelect: q.multiSelect ?? false,
          })
        }
        return { behavior: 'allow', updatedInput: { questions, answers } }
      }
      if (role !== 'dev' && WRITE_TOOLS.has(toolName)) {
        return { behavior: 'deny', message: `L'agent ${role} ne modifie pas les fichiers.` }
      }
      return { behavior: 'allow', updatedInput: input }
    }

    const tools = TOOLS[role]
    const conversation = query({
      prompt: ctx.prompt,
      options: {
        cwd: ctx.workdir,
        additionalDirectories: [ctx.repoDir],
        model: ctx.model || undefined,
        resume: ctx.resumeSessionId,
        abortController,
        systemPrompt: { type: 'preset', preset: 'claude_code', append: ctx.systemPrompt },
        // CLAUDE.md et réglages du dépôt, pas ceux de l'utilisateur du serveur.
        settingSources: ['project'],
        tools: tools ? [...tools] : undefined,
        mcpServers: {
          [MCP_SERVER_NAME]: { type: 'http', url: ctx.mcpUrl, timeout: 24 * 3600_000 },
        },
        canUseTool,
      },
    })

    for await (const message of conversation) {
      switch (message.type) {
        case 'system':
          if (message.subtype === 'init') ctx.setSessionId(message.session_id)
          break
        case 'assistant':
          // Les messages des sous-agents encombreraient le fil.
          if (message.parent_tool_use_id) break
          for (const block of message.message.content) {
            if (block.type === 'text' && block.text.trim()) {
              ctx.emit('text', block.text.trim())
            } else if (block.type === 'tool_use' || block.type === 'mcp_tool_use') {
              const platformTool = platformToolName(block.name)
              if (platformTool) {
                ctx.emit('mcp', summarizeToolInput(platformTool, block.input), platformTool)
              } else if (block.name !== 'AskUserQuestion') {
                ctx.emit('tool', summarizeToolInput(block.name, block.input), block.name)
              }
            }
          }
          break
        case 'result':
          if (message.subtype === 'success') {
            return {
              summary: firstLine(message.result) || 'Terminé',
              costUsd: message.total_cost_usd,
            }
          }
          throw new Error(message.errors.join(' · ') || message.subtype)
      }
    }
    throw new Error('La session Claude s’est terminée sans résultat')
  }
}
