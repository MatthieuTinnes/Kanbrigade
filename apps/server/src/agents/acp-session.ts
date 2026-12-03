import { basename } from 'node:path'
import type * as acp from '@agentclientprotocol/sdk'
import type { Usage } from '@agentclientprotocol/sdk/unstable'
import type {
  EffortLevel,
  Locale,
  McpServerConfig,
  QuestionOption,
  RunEventKind,
  TokenUsage,
} from '@kanbrigade/shared'
import { AcpProcess } from '../harnesses/acp-process.js'
import type { HarnessDefinition } from '../harnesses/catalog.js'
import type { AskInput } from './agent-runner.js'
import { acpSupports, platformMcpServer, toAcpMcpServer, toolServer } from './mcp-servers.js'
import { splitDetails, threadTexts, type ThreadTexts } from './thread-texts.js'
import { platformToolName, summarizeToolInput } from './tool-summary.js'

/** Tool kinds granted to agents that do not modify the repository. */
const READ_KINDS = new Set<acp.ToolKind>(['read', 'search', 'think', 'fetch'])

/**
 * Tools of kind `other` that such agents still need, by name: Claude's questions and skills.
 * `other` itself is not granted: it is the kind of the MCP tools (a server `toolServer` does not
 * recognize from the name, or the harness's own configuration), and of tools that write
 * (Claude's `NotebookEdit`). The other harnesses only ask before the shell, writes, fetches and
 * MCP tools.
 */
const READ_ONLY_TOOLS = new Set(['AskUserQuestion', 'Skill'])

/** Whether a tool call only reads: what the agents that do not modify the repository get. */
export function isReadOnlyTool(
  toolCall: Pick<acp.ToolCallUpdate, 'kind' | 'title' | '_meta'> & { name?: string | null },
): boolean {
  const kind = toolCall.kind ?? 'other'
  if (READ_KINDS.has(kind)) return true
  const claude = (toolCall._meta?.claudeCode ?? {}) as { toolName?: unknown }
  const name = typeof claude.toolName === 'string' ? claude.toolName : toolCall.name
  return kind === 'other' && READ_ONLY_TOOLS.has(name ?? '')
}

/** Tool name shown for an ACP kind, when the harness does not name the tool. */
const KIND_TOOLS: Partial<Record<acp.ToolKind, string>> = {
  read: 'Read',
  edit: 'Edit',
  delete: 'Delete',
  move: 'Move',
  search: 'Grep',
  execute: 'Bash',
  fetch: 'WebFetch',
}

/** Tools the thread does not need: the question is shown separately. */
const HIDDEN_TOOLS = new Set(['AskUserQuestion'])

/** What a session reports back: its thread, its cost, and the questions it asks. */
export interface AcpSessionContext {
  emit(kind: RunEventKind, text: string, tool?: string): void
  setSessionId(id: string): void
  setCost(usd: number): void
  /** Tokens of one turn, when the harness reports them; absent: they are not recorded. */
  addUsage?(usage: TokenUsage): void
  /** Asks the user a question; resolves with their answer. */
  ask(input: AskInput): Promise<string>
}

export interface AcpSessionOptions {
  harness: { definition: HarnessDefinition; dir: string }
  cwd: string
  /** Other directories the agent may read, when the harness supports it. */
  additionalDirectories?: string[]
  env: Record<string, string>
  /** URL of the platform MCP server, specific to this run or this conversation. */
  mcpUrl: string
  /** External MCP servers the project enables for this role. */
  mcpServers: McpServerConfig[]
  model?: string
  /** Reasoning effort; absent: the model's default. */
  effort?: EffortLevel
  /** ACP session of the agent to resume. */
  resumeSessionId?: string
  /**
   * Tool policy: platform tools are always allowed. `server`: the external MCP server the
   * tool comes from.
   */
  allow(toolCall: acp.ToolCallUpdate, server?: McpServerConfig): boolean
  /** Who a refusal is reported for: the run's role, or `ThreadTexts.chatAgent`. */
  agentLabel: string
  /** Language of what the session writes in the thread. */
  locale: Locale
}

/**
 * ACP session of a harness: one process, one session (new or resumed), then as many turns
 * as needed. Questions come through `elicitation/create` (the harness's native tool).
 */
export class AcpSession {
  readonly #thread: Thread

  private constructor(
    private readonly process: AcpProcess,
    readonly sessionId: string,
    thread: Thread,
    private readonly ctx: AcpSessionContext,
    private readonly texts: ThreadTexts,
  ) {
    this.#thread = thread
  }

  /** Last message of the agent. */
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
    const texts = threadTexts(options.locale)
    const thread = new Thread(ctx)
    const launch = definition.acp(dir, {
      model: options.model,
      effort: options.effort,
      mcpServers: options.mcpServers.map((server) => server.name),
    })
    const env = { ...options.env, ...launch.env }
    const agent = new AcpProcess({ ...launch, env }, options.cwd, {
      update: ({ update }) => thread.update(update),
      permission: async (request) => permission(options, texts, ctx, request),
      elicitation: (request) => elicit(ctx, request),
    })
    try {
      const info = await agent.initialize(true)
      const caps = info.agentCapabilities
      const external = options.mcpServers.filter((server) => {
        const supported = acpSupports(server, caps?.mcpCapabilities)
        if (!supported) {
          ctx.emit('status', texts.mcpServerSkipped(server.name, server.transport))
        }
        return supported
      })
      const session: acp.NewSessionRequest = {
        cwd: options.cwd,
        mcpServers: [platformMcpServer(options.mcpUrl), ...external].map(toAcpMcpServer),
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
          // The harness replays the history: already in the thread.
          thread.muted = true
          const loaded = await agent.request(
            agent.agent.request('session/load', { ...session, sessionId }),
          )
          thread.muted = false
          configOptions = loaded?.configOptions
        } else {
          throw new Error('This harness cannot resume a session')
        }
      } else {
        const created = await agent.request(agent.agent.request('session/new', session))
        sessionId = created.sessionId
        configOptions = created.configOptions
      }
      ctx.setSessionId(sessionId)
      if (options.model && !definition.cliModels) {
        configOptions = await setModel(agent, ctx, texts, sessionId, configOptions, options.model)
      }
      // After the model: the levels on offer depend on it.
      if (options.effort && !definition.launchEffort) {
        await setEffort(agent, ctx, texts, sessionId, configOptions, options.effort)
      }
      signal.throwIfAborted()
      return new AcpSession(agent, sessionId, thread, ctx, texts)
    } catch (error) {
      agent.close()
      throw error
    }
  }

  /** One turn: sends the message and waits for the full response; stopping cancels the turn. */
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
      // Unstable in ACP and not filled by every harness: tokens of this turn only.
      const usage = (response as acp.PromptResponse & { usage?: Usage | null }).usage
      if (usage) this.ctx.addUsage?.(tokenUsage(usage))
      signal.throwIfAborted()
      if (response.stopReason === 'cancelled') throw new Error(this.texts.turnCancelled)
      if (response.stopReason === 'refusal') throw new Error(this.texts.modelRefused)
      return response
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }

  close() {
    this.process.close()
  }
}

function tokenUsage(usage: Usage): TokenUsage {
  return {
    input: usage.inputTokens ?? 0,
    output: usage.outputTokens ?? 0,
    ...(usage.cachedReadTokens != null && { cacheRead: usage.cachedReadTokens }),
    ...(usage.cachedWriteTokens != null && { cacheWrite: usage.cachedWriteTokens }),
    ...(usage.thoughtTokens != null && { thought: usage.thoughtTokens }),
  }
}

type ConfigOptions = acp.SessionConfigOption[] | null | undefined

/**
 * Picks the model through the session option of category `model`, if the harness has one.
 * Returns the session's options after the change.
 */
async function setModel(
  agent: AcpProcess,
  ctx: AcpSessionContext,
  texts: ThreadTexts,
  sessionId: string,
  options: ConfigOptions,
  model: string,
): Promise<ConfigOptions> {
  const option = options?.find((o) => o.category === 'model')
  if (!option) {
    ctx.emit('status', texts.modelUnsupported(model))
    return options
  }
  try {
    const response = await agent.request(
      agent.agent.request('session/set_config_option', {
        sessionId,
        configId: option.id,
        value: model,
      }),
    )
    return response.configOptions
  } catch (error) {
    ctx.emit('status', texts.modelRejected(model, (error as Error).message))
    return options
  }
}

/**
 * Picks the reasoning effort through the session option of category `thought_level`, if the
 * model offers that level.
 */
async function setEffort(
  agent: AcpProcess,
  ctx: AcpSessionContext,
  texts: ThreadTexts,
  sessionId: string,
  options: ConfigOptions,
  effort: EffortLevel,
) {
  const option = options?.find((o) => o.category === 'thought_level')
  if (option?.type !== 'select' || !selectValues(option.options).includes(effort)) {
    ctx.emit('status', texts.effortUnsupported(effort))
    return
  }
  try {
    await agent.request(
      agent.agent.request('session/set_config_option', {
        sessionId,
        configId: option.id,
        value: effort,
      }),
    )
  } catch (error) {
    ctx.emit('status', texts.effortRejected(effort, (error as Error).message))
  }
}

function selectValues(options: acp.SessionConfigSelectOptions): string[] {
  return options.flatMap((o) => ('group' in o ? o.options : [o])).map((o) => o.value)
}

/** Like `canUseTool`: the platform tools are always allowed, the rest according to the policy. */
function permission(
  options: AcpSessionOptions,
  texts: ThreadTexts,
  ctx: AcpSessionContext,
  { toolCall, options: choices }: acp.RequestPermissionRequest,
): acp.RequestPermissionResponse {
  const server = toolServer(toolCall, options.mcpServers)
  const allowed = server
    ? options.allow(toolCall, server)
    : Boolean(platformToolName(toolName(toolCall) ?? '')) || options.allow(toolCall)
  // "Once": "always" would make the harness write settings into the worktree.
  const order: acp.PermissionOptionKind[] = allowed
    ? ['allow_once', 'allow_always']
    : ['reject_once', 'reject_always']
  const option = order.map((kind) => choices.find((o) => o.kind === kind)).find(Boolean)
  if (!allowed) {
    ctx.emit(
      'status',
      texts.toolRefused(options.agentLabel, toolCall.title ?? toolCall.kind ?? 'tool'),
    )
  }
  return option
    ? { outcome: { outcome: 'selected', optionId: option.optionId } }
    : { outcome: { outcome: 'cancelled' } }
}

const toolName = (toolCall: Pick<acp.ToolCallUpdate, 'title'> & { name?: string | null }) =>
  toolCall.name || toolCall.title || undefined

// ── Native questions ───────────────────────────────────────────────────────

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
 * `elicitation/create` form (Claude's `AskUserQuestion`): one Kanbrigade question per
 * choice field. An answer outside the options goes into the free field
 * `<field>_custom` when the form offers one.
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
      const [picked, details] = splitDetails(answer)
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
    // Question abandoned: the run stops.
    return { action: 'cancel' }
  }
  return { action: 'accept', content }
}

// ── Session thread ─────────────────────────────────────────────────────────

interface ToolState {
  title?: string | null
  name?: string | null
  kind?: acp.ToolKind | null
  rawInput?: unknown
  locations?: acp.ToolCallLocation[] | null
  emitted: boolean
}

/**
 * Turns the `session/update`s into thread entries: one text per agent message,
 * one tool when its call is finished (its title is then final).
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

  /** End of the turn: the current text and the tools left without a final status. */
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
