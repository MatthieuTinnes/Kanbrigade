import { basename } from 'node:path'
import type * as acp from '@agentclientprotocol/sdk'
import type { QuestionOption, RunEventKind } from '@kanbrigade/shared'
import { AcpProcess } from '../harnesses/acp-process.js'
import type { HarnessDefinition } from '../harnesses/catalog.js'
import type { AskInput } from './agent-runner.js'
import { MCP_SERVER_NAME, platformToolName, summarizeToolInput } from './tool-summary.js'

/** Genres d'outils accordés aux agents qui ne modifient pas le dépôt. */
export const READ_KINDS = new Set<acp.ToolKind>(['read', 'search', 'think', 'fetch', 'other'])

/** Nom d'outil affiché pour un genre ACP, quand le harnais ne nomme pas l'outil. */
const KIND_TOOLS: Partial<Record<acp.ToolKind, string>> = {
  read: 'Read',
  edit: 'Edit',
  delete: 'Delete',
  move: 'Move',
  search: 'Grep',
  execute: 'Bash',
  fetch: 'WebFetch',
}

/** Outils dont le fil n'a pas besoin : la question s'affiche à part. */
const HIDDEN_TOOLS = new Set(['AskUserQuestion'])

/** What a session reports back: its thread, its cost, and the questions it asks. */
export interface AcpSessionContext {
  emit(kind: RunEventKind, text: string, tool?: string): void
  setSessionId(id: string): void
  setCost(usd: number): void
  /** Pose une question à l'utilisateur ; se résout avec sa réponse. */
  ask(input: AskInput): Promise<string>
}

export interface AcpSessionOptions {
  harness: { definition: HarnessDefinition; dir: string }
  cwd: string
  /** Other directories the agent may read, when the harness supports it. */
  additionalDirectories?: string[]
  env: Record<string, string>
  /** URL du serveur MCP de la plateforme, propre à cette exécution ou à cette conversation. */
  mcpUrl: string
  model?: string
  /** Session ACP de l'agent à reprendre. */
  resumeSessionId?: string
  /** Tool policy: platform tools are always allowed. */
  allow(toolCall: acp.ToolCallUpdate): boolean
  /** Who a refusal is reported for: « Refusé à l’agent spec : … ». */
  agentLabel: string
}

/**
 * Session ACP d'un harnais : un processus, une session (nouvelle ou reprise), puis autant de
 * tours que nécessaire. Les questions arrivent par `elicitation/create` (outil natif du harnais).
 */
export class AcpSession {
  readonly #thread: Thread

  private constructor(
    private readonly process: AcpProcess,
    readonly sessionId: string,
    thread: Thread,
  ) {
    this.#thread = thread
  }

  /** Dernier message de l'agent. */
  get lastMessage(): string {
    return this.#thread.lastMessage
  }

  get costUsd(): number | undefined {
    return this.#thread.costUsd
  }

  static async open(
    options: AcpSessionOptions,
    ctx: AcpSessionContext,
    signal: AbortSignal,
  ): Promise<AcpSession> {
    const { definition, dir } = options.harness
    const thread = new Thread(ctx)
    const launch = definition.acp(dir, { model: options.model })
    const env = { ...options.env, ...launch.env }
    const agent = new AcpProcess({ ...launch, env }, options.cwd, {
      update: ({ update }) => thread.update(update),
      permission: async (request) => permission(options, ctx, request),
      elicitation: (request) => elicit(ctx, request),
    })
    try {
      const info = await agent.initialize(true)
      const caps = info.agentCapabilities
      const session: acp.NewSessionRequest = {
        cwd: options.cwd,
        mcpServers: [
          { type: 'http' as const, name: MCP_SERVER_NAME, url: options.mcpUrl, headers: [] },
        ],
        ...(caps?.sessionCapabilities?.additionalDirectories &&
          options.additionalDirectories?.length && {
            additionalDirectories: options.additionalDirectories,
          }),
      }
      let sessionId: string
      let configOptions: acp.SessionConfigOption[] | null | undefined
      if (options.resumeSessionId) {
        sessionId = options.resumeSessionId
        if (caps?.sessionCapabilities?.resume) {
          const resumed = await agent.request(
            agent.agent.request('session/resume', { ...session, sessionId }),
          )
          configOptions = resumed.configOptions
        } else if (caps?.loadSession) {
          // Le harnais rejoue l'historique : déjà dans le fil.
          thread.muted = true
          const loaded = await agent.request(
            agent.agent.request('session/load', { ...session, sessionId }),
          )
          thread.muted = false
          configOptions = loaded?.configOptions
        } else {
          throw new Error('Ce harnais ne sait pas reprendre une session')
        }
      } else {
        const created = await agent.request(agent.agent.request('session/new', session))
        sessionId = created.sessionId
        configOptions = created.configOptions
      }
      ctx.setSessionId(sessionId)
      if (options.model && !definition.cliModels) {
        await setModel(agent, ctx, sessionId, configOptions, options.model)
      }
      signal.throwIfAborted()
      return new AcpSession(agent, sessionId, thread)
    } catch (error) {
      agent.close()
      throw error
    }
  }

  /** Un tour : envoie le message et attend la fin de la réponse ; l'arrêt annule le tour. */
  async prompt(text: string, signal: AbortSignal): Promise<acp.PromptResponse> {
    signal.throwIfAborted()
    const { sessionId } = this
    const cancel = () =>
      void this.process.agent.notify('session/cancel', { sessionId }).catch(() => undefined)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const response = await this.process.request(
        this.process.agent.request('session/prompt', {
          sessionId,
          prompt: [{ type: 'text', text }],
        }),
      )
      this.#thread.flush()
      signal.throwIfAborted()
      if (response.stopReason === 'cancelled') throw new Error('Tour annulé par le harnais')
      if (response.stopReason === 'refusal') throw new Error('Le modèle a refusé de poursuivre')
      return response
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }

  close() {
    this.process.close()
  }
}

/** Choisit le modèle par l'option de session de catégorie `model`, si le harnais en a une. */
async function setModel(
  agent: AcpProcess,
  ctx: AcpSessionContext,
  sessionId: string,
  options: acp.SessionConfigOption[] | null | undefined,
  model: string,
) {
  const option = options?.find((o) => o.category === 'model')
  if (!option) {
    ctx.emit('status', `Ce harnais ne propose pas de choisir le modèle : ${model} ignoré`)
    return
  }
  try {
    await agent.request(
      agent.agent.request('session/set_config_option', {
        sessionId,
        configId: option.id,
        value: model,
      }),
    )
  } catch (error) {
    ctx.emit('status', `Modèle ${model} refusé (${(error as Error).message}) : modèle par défaut`)
  }
}

/** Comme `canUseTool` : les outils de la plateforme sont toujours accordés, le reste selon la politique. */
function permission(
  options: AcpSessionOptions,
  ctx: AcpSessionContext,
  { toolCall, options: choices }: acp.RequestPermissionRequest,
): acp.RequestPermissionResponse {
  const allowed = Boolean(platformToolName(toolName(toolCall) ?? '')) || options.allow(toolCall)
  // « Une fois » : « toujours » ferait écrire au harnais des réglages dans le worktree.
  const order: acp.PermissionOptionKind[] = allowed
    ? ['allow_once', 'allow_always']
    : ['reject_once', 'reject_always']
  const option = order.map((kind) => choices.find((o) => o.kind === kind)).find(Boolean)
  if (!allowed) {
    ctx.emit(
      'status',
      `Refusé à l’agent ${options.agentLabel} : ${toolCall.title ?? toolCall.kind ?? 'outil'}`,
    )
  }
  return option
    ? { outcome: { outcome: 'selected', optionId: option.optionId } }
    : { outcome: { outcome: 'cancelled' } }
}

const toolName = (toolCall: Pick<acp.ToolCallUpdate, 'title'> & { name?: string | null }) =>
  toolCall.name || toolCall.title || undefined

// ── Questions natives ──────────────────────────────────────────────────────

interface SchemaProperty {
  type?: string
  title?: string
  description?: string
  enum?: string[]
  oneOf?: { const: string; title?: string; description?: string }[]
  anyOf?: { const: string; title?: string; description?: string }[]
  items?: { enum?: string[]; anyOf?: { const: string; title?: string }[] }
}

interface Choice {
  value: string
  label: string
  description?: string
}

function choices(property: SchemaProperty): Choice[] {
  const consts = property.oneOf ?? property.anyOf ?? property.items?.anyOf
  if (consts) {
    return consts.map((c) => ({
      value: c.const,
      label: c.title ?? c.const,
      description: 'description' in c ? (c.description as string | undefined) : undefined,
    }))
  }
  return (property.enum ?? property.items?.enum ?? []).map((v) => ({ value: v, label: v }))
}

/**
 * Formulaire `elicitation/create` (l'`AskUserQuestion` de Claude) : une question
 * Kanbrigade par champ à choix. Une réponse hors des options va dans le champ libre
 * `<champ>_custom` quand le formulaire en propose un.
 */
async function elicit(
  ctx: AcpSessionContext,
  request: acp.CreateElicitationRequest,
): Promise<acp.CreateElicitationResponse> {
  const form = request as acp.CreateElicitationRequest & {
    requestedSchema?: { properties?: Record<string, SchemaProperty> }
  }
  if (request.mode !== 'form' || !form.requestedSchema) return { action: 'decline' }
  const properties = form.requestedSchema.properties ?? {}
  const fields = Object.entries(properties).filter(([key]) => !key.endsWith('_custom'))
  const content: Record<string, string | string[]> = {}
  try {
    for (const [key, property] of fields) {
      const options = choices(property)
      const multiSelect = property.type === 'array'
      const answer = await ctx.ask({
        question:
          fields.length === 1
            ? request.message
            : (property.description ?? property.title ?? request.message),
        header: property.title,
        options: options.map(({ label, description }): QuestionOption => ({ label, description })),
        multiSelect,
      })
      const [picked = '', details] = answer.split('\n\nPrécisions : ')
      const labels = multiSelect ? picked.split(', ') : [picked]
      const values = labels
        .map((label) => options.find((o) => o.label === label)?.value)
        .filter((v): v is string => v !== undefined)
      const custom = `${key}_custom`
      if (values.length) content[key] = multiSelect ? values : values[0]!
      if (!values.length || details) {
        const free = values.length ? details! : answer
        if (custom in properties) content[custom] = free
        else if (!values.length) content[key] = multiSelect ? [free] : free
      }
    }
  } catch {
    // Question abandonnée : l'exécution s'arrête.
    return { action: 'cancel' }
  }
  return { action: 'accept', content }
}

// ── Fil de la session ──────────────────────────────────────────────────────

interface ToolState {
  title?: string | null
  name?: string | null
  kind?: acp.ToolKind | null
  rawInput?: unknown
  locations?: acp.ToolCallLocation[] | null
  emitted: boolean
}

/**
 * Transforme les `session/update` en entrées du fil : un texte par message de
 * l'agent, un outil quand son appel est terminé (son titre est alors définitif).
 */
class Thread {
  muted = false
  lastMessage = ''
  costUsd?: number
  #text = ''
  #messageId?: string | null
  readonly #tools = new Map<string, ToolState>()

  constructor(private readonly ctx: AcpSessionContext) {}

  update(update: acp.SessionUpdate) {
    if (this.muted) return
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
        if (update.messageId && update.messageId !== this.#messageId) this.#flushText()
        this.#messageId = update.messageId
        if (update.content.type === 'text') this.#text += update.content.text
        break
      case 'tool_call':
        this.#flushText()
        this.#tools.set(update.toolCallId, {
          title: update.title,
          name: update.name,
          kind: update.kind,
          rawInput: update.rawInput,
          locations: update.locations,
          emitted: false,
        })
        if (update.status === 'completed' || update.status === 'failed') {
          this.#emitTool(update.toolCallId)
        }
        break
      case 'tool_call_update': {
        const tool = this.#tools.get(update.toolCallId)
        if (!tool) break
        if (update.title) tool.title = update.title
        if (update.kind) tool.kind = update.kind
        if (update.rawInput !== undefined) tool.rawInput = update.rawInput
        if (update.locations) tool.locations = update.locations
        if (update.status === 'completed' || update.status === 'failed') {
          this.#emitTool(update.toolCallId)
        }
        break
      }
      case 'usage_update':
        if (update.cost?.currency === 'USD') {
          this.costUsd = update.cost.amount
          this.ctx.setCost(update.cost.amount)
        }
        break
    }
  }

  /** Fin du tour : le texte en cours et les outils restés sans statut final. */
  flush() {
    this.#flushText()
    for (const id of this.#tools.keys()) this.#emitTool(id)
  }

  #flushText() {
    const text = this.#text.trim()
    this.#text = ''
    if (!text) return
    this.lastMessage = text
    this.ctx.emit('text', text)
  }

  #emitTool(id: string) {
    const tool = this.#tools.get(id)
    if (!tool || tool.emitted) return
    tool.emitted = true
    const name = toolName(tool)
    const platformTool = platformToolName(name ?? '')
    if (platformTool) {
      this.ctx.emit('mcp', summarizeToolInput(platformTool, tool.rawInput), platformTool)
      return
    }
    if (name && HIDDEN_TOOLS.has(name)) return
    if (tool.kind === 'think' || tool.kind === 'switch_mode') return
    const label =
      (tool.name || undefined) ?? (tool.kind && KIND_TOOLS[tool.kind]) ?? tool.title ?? 'Outil'
    this.ctx.emit('tool', toolSummary(tool, label), label)
  }
}

function toolSummary(tool: ToolState, label: string): string {
  const input = (tool.rawInput ?? {}) as Record<string, unknown>
  if (typeof input.command === 'string') return summarizeToolInput('Bash', input)
  const path = tool.locations?.[0]?.path
  if (path) return basename(path)
  if (tool.rawInput !== undefined && label in KNOWN_SUMMARIES) {
    return summarizeToolInput(label, tool.rawInput)
  }
  return tool.title ?? ''
}

const KNOWN_SUMMARIES = { Read: 1, Edit: 1, Write: 1, Grep: 1, Glob: 1, WebFetch: 1, WebSearch: 1 }
