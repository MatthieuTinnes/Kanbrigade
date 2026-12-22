import {
  AGENT_LABELS,
  AnswerChatQuestionBody,
  chatColumns,
  columnTitle,
  CreateConversationBody,
  DEFAULT_USER_ID,
  effortFor,
  type Effort,
  type Settings,
  enabledMcpServers,
  findColumn,
  SendChatMessageBody,
  UpdateConversationBody,
  workflowRoles,
  type ChatEvent,
  type ChatEventKind,
  type ChatQuestion,
  type ChatSettingsAction,
  type ChatTicketAction,
  type ColumnId,
  type Conversation,
  type ConversationMatch,
  HarnessId,
  type Project,
  type RunEventKind,
  type Ticket,
  type TicketId,
  type TicketSnapshot,
  type TokenUsage,
} from '@kanbrigade/shared'
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import { agentEnv } from '../agents/agent-env.js'
import { firstLine, type AskInput } from '../agents/agent-runner.js'
import { threadTexts, type ThreadTexts } from '../agents/thread-texts.js'
import {
  chatDefaultColumn,
  chatPrompt,
  chatSystemPrompt,
  firstMessage,
  type ChatCode,
} from '../agents/prompts.js'
import type { Config } from '../config.js'
import type { Db } from '../db/client.js'
import { conversationEvents, conversations, conversationUsage } from '../db/schema.js'
import type { EventBus } from '../events/event-bus.js'
import type { ForgeService } from '../forges/forge-service.js'
import { secretToken, shortId } from '../lib/ids.js'
import { conflict, HttpError, notFound } from '../lib/http-error.js'
import { attachmentContent, ticketText, type AttachmentContent } from '../mcp/ticket-tools.js'
import type { ProjectService } from '../projects/project-service.js'
import type { ChatCheckout, Workspaces } from '../projects/workspaces.js'
import type { Accounts } from '../accounts/accounts.js'
import type { SettingsService } from '../settings/settings-service.js'
import type { SkillLibraries } from '../skills/skill-service.js'
import type { TicketService } from '../tickets/ticket-service.js'
import type { ChatAgentContext, ChatAgentSession, ChatRunner } from './chat-runner.js'
import {
  ChatSettings,
  publicSettingsAction,
  type SettingsChange,
  type SettingsScope,
} from './chat-settings.js'

type ConversationRow = typeof conversations.$inferSelect
type EventRow = typeof conversationEvents.$inferSelect

/** An idle agent process is stopped after this delay; the next message resumes its session. */
const IDLE_MS = 15 * 60_000

/** Platform tools whose call is shown as a change card rather than a tool line. */
const CARD_TOOLS = new Set([
  'create_ticket',
  'update_ticket',
  'create_mcp_server',
  'update_mcp_server',
  'delete_mcp_server',
  'create_skill',
  'edit_skill',
  'delete_skill',
  'create_agent_profile',
  'update_agent_profile',
  'delete_agent_profile',
  'set_project_mcp_servers',
  'set_project_skills',
  'set_workflow',
])

/** Conversations returned by a search of the messages. */
const SEARCH_LIMIT = 20
/** Characters kept on each side of the text found in a message. */
const SNIPPET_CONTEXT = 40

interface LiveAgent {
  projectId: string
  session: ChatAgentSession
  timer?: NodeJS.Timeout
}

interface PendingQuestion {
  conversationId: string
  resolve(answer: string): void
  reject(error: Error): void
}

/** Builds the message for the agent once the code is synced: copies by project, moved copies. */
type PromptBuilder = (codes: Map<string, ChatCode>, newCode: ChatCode[]) => string

/**
 * Conversations with the chat agent of a project. The agent reads, read only, an up-to-date copy
 * of the project's code and of the other projects cited (`@projet`), and creates or edits tickets
 * through the platform MCP server, in Backlog and Prêt only, where no agent starts. Each change is
 * recorded with the ticket's previous state, so that the user can undo it.
 */
export class ChatService {
  readonly #agents = new Map<string, LiveAgent>()
  readonly #turns = new Map<string, AbortController>()
  readonly #pending = new Map<number, PendingQuestion>()
  /** Changes undone by the user since the agent's last turn, told with the next message. */
  readonly #undone = new Map<string, string[]>()
  readonly #executions = new Set<Promise<void>>()
  /** Sync in progress of each project's checkout, shared by its conversations. */
  readonly #syncs = new Map<string, Promise<ChatCheckout>>()
  /** Commit each conversation's agent last read of each project (`conversation:projet`). */
  readonly #commits = new Map<string, string>()
  /** Skills last reported in each conversation's thread. */
  readonly #skillSummaries = new Map<string, string>()
  #closing = false
  /** Settings tools of the chat agent: its project owner's MCP catalog, skills, profiles, workflows, automations. */
  readonly settingsTools: ChatSettings

  constructor(
    private readonly db: Db,
    private readonly events: EventBus,
    private readonly projects: ProjectService,
    private readonly tickets: TicketService,
    private readonly forge: Pick<ForgeService, 'summary'>,
    private readonly workspaces: Workspaces,
    private readonly settings: SettingsService,
    /** The harness accounts of each project's owner. */
    private readonly accounts: Pick<Accounts, 'env'>,
    private readonly runner: ChatRunner,
    private readonly skills: Pick<SkillLibraries, 'of'>,
    automations: ConstructorParameters<typeof ChatSettings>[3],
    private readonly config: Pick<Config, 'internalUrl'>,
    private readonly log: FastifyBaseLogger,
  ) {
    this.settingsTools = new ChatSettings(settings, projects, skills, automations)
    events.subscribe((event) => {
      if (event.type !== 'project.deleted') return
      for (const [id, agent] of this.#agents) {
        if (agent.projectId === event.projectId) this.#stop(id)
      }
    })
  }

  // ── Reading ──────────────────────────────────────────────────────────────

  /** Conversations of the projects given, the most recently active first. */
  list(projectIds: readonly string[]): Conversation[] {
    if (!projectIds.length) return []
    const rows = this.db
      .select()
      .from(conversations)
      .where(inArray(conversations.projectId, [...projectIds]))
      .orderBy(desc(conversations.updatedAt))
      .all()
    const counts = this.#ticketCounts(rows.map((r) => r.id))
    return rows.map((row) => toConversation(row, counts.get(row.id) ?? 0))
  }

  get(id: string): Conversation {
    return this.#toConversation(this.#row(id))
  }

  /** Project of a conversation; undefined if it does not exist. */
  projectOf(id: string): string | undefined {
    return this.db
      .select({ projectId: conversations.projectId })
      .from(conversations)
      .where(eq(conversations.id, id))
      .get()?.projectId
  }

  findByMcpToken(token: string): Conversation | undefined {
    const row = this.db.select().from(conversations).where(eq(conversations.mcpToken, token)).get()
    return row && this.#toConversation(row)
  }

  /**
   * Conversations of the projects given whose messages (the user's and the agent's) contain
   * `query`, most recent first, with the first passage found in each.
   */
  search(projectIds: readonly string[], query: string): ConversationMatch[] {
    if (!projectIds.length) return []
    const needle = query.trim().toLowerCase()
    const pattern = `%${needle.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    const rows = this.db
      .select({
        conversationId: conversationEvents.conversationId,
        eventId: conversationEvents.id,
        text: conversationEvents.text,
      })
      .from(conversationEvents)
      .innerJoin(conversations, eq(conversations.id, conversationEvents.conversationId))
      .where(
        and(
          inArray(conversations.projectId, [...projectIds]),
          inArray(conversationEvents.kind, ['user', 'text']),
          // LIKE ignores the case of ASCII letters only.
          sql`${conversationEvents.text} like ${pattern} escape '\\'`,
        ),
      )
      .orderBy(desc(conversations.updatedAt), asc(conversationEvents.id))
      .all()
    const matches = new Map<string, ConversationMatch>()
    for (const row of rows) {
      if (matches.has(row.conversationId)) continue
      matches.set(row.conversationId, {
        conversationId: row.conversationId,
        eventId: row.eventId,
        snippet: snippet(row.text, needle),
      })
      if (matches.size === SEARCH_LIMIT) break
    }
    return [...matches.values()]
  }

  thread(id: string): ChatEvent[] {
    this.#row(id)
    return this.db
      .select()
      .from(conversationEvents)
      .where(eq(conversationEvents.conversationId, id))
      .orderBy(asc(conversationEvents.id))
      .all()
      .map(toEvent)
  }

  // ── Conversations ────────────────────────────────────────────────────────

  create(projectId: string, input: CreateConversationBody): Conversation {
    const body = CreateConversationBody.parse(input)
    const project = this.projects.get(projectId)
    const agent =
      body.agent ??
      chatHarness(project) ??
      HarnessId.options.find((harness) => this.runner.isReady(harness))
    if (!agent) throw new HttpError(422, 'noHarnessInstalled')
    if (!this.runner.isReady(agent)) {
      throw new HttpError(422, 'harnessNotInstalled', { harness: AGENT_LABELS[agent] })
    }
    const id = shortId()
    this.db
      .insert(conversations)
      .values({
        id,
        projectId,
        // No title until the first message names it: the web shows its own "New conversation".
        title: '',
        agent,
        model: body.model || this.#model(project, agent),
        effort: effortFor(agent, body.effort) || this.#effort(project, agent),
        mcpToken: secretToken(),
      })
      .run()
    return this.#publish(id)
  }

  /**
   * Renames or pins the conversation, or changes the model or the effort of the next messages:
   * the agent's process then stops, and the next message resumes its session with them.
   */
  update(id: string, input: UpdateConversationBody): Conversation {
    const body = UpdateConversationBody.parse(input)
    const conversation = this.get(id)
    const modelChanged = body.model !== undefined && (conversation.model ?? '') !== body.model
    const effort =
      body.effort === undefined ? undefined : effortFor(conversation.agent, body.effort)
    const effortChanged = effort !== undefined && (conversation.effort ?? '') !== effort
    if (conversation.status !== 'idle') {
      if (modelChanged) throw conflict('chatModelChangeBusy')
      if (effortChanged) throw conflict('chatEffortChangeBusy')
    }
    const patch: Partial<ConversationRow> = {
      ...(body.title !== undefined && body.title !== conversation.title && { title: body.title }),
      ...(body.pinned !== undefined &&
        body.pinned !== conversation.pinned && { pinned: body.pinned }),
      ...(modelChanged && { model: body.model }),
      ...(effortChanged && { effort }),
    }
    if (!Object.keys(patch).length) return conversation
    if (modelChanged || effortChanged) this.#stop(id)
    this.#update(id, patch)
    const texts = this.#texts(conversation.projectId)
    if (modelChanged) this.#emit(id, 'status', texts.model(body.model))
    if (effortChanged) this.#emit(id, 'status', texts.effort(effort))
    return this.#publish(id)
  }

  delete(id: string) {
    const { projectId } = this.get(id)
    this.#stop(id)
    this.db.delete(conversations).where(eq(conversations.id, id)).run()
    this.#undone.delete(id)
    for (const key of this.#commits.keys()) {
      if (key.startsWith(`${id}:`)) this.#commits.delete(key)
    }
    this.events.publish({ type: 'conversation.deleted', projectId, conversationId: id })
  }

  /** Sends a message: the agent answers in the background, in the conversation's thread. */
  async send(id: string, input: SendChatMessageBody): Promise<Conversation> {
    const body = SendChatMessageBody.parse(input)
    const conversation = this.get(id)
    if (conversation.status === 'waiting_input') {
      throw conflict('chatAwaitingAnswer')
    }
    if (conversation.status !== 'idle') throw conflict('chatBusy')
    const attached = await this.#attached(conversation.projectId, body.ticketIds)
    const known = new Set(this.#projects(conversation.projectId).map((p) => p.id))
    const cited = [...new Set(body.projectIds)].filter(
      (p) =>
        known.has(p) && p !== conversation.projectId && !conversation.linkedProjectIds.includes(p),
    )

    this.#emit(id, 'user', body.text)
    if (cited.length) {
      this.#update(id, { linkedProjects: [...conversation.linkedProjectIds, ...cited] })
      const names = cited.map((p) => this.projects.get(p).name).join(', ')
      this.#emit(id, 'status', this.#texts(conversation.projectId).projectCited(names))
    }
    const undone = this.#undone.get(id) ?? []
    this.#undone.delete(id)
    this.#update(id, {
      status: 'running',
      updatedAt: now(),
      ...(!conversation.title && { title: firstLine(body.text, 80) }),
    })
    const execution = this.#turn(id, (codes, newCode) =>
      chatPrompt(
        body.text,
        {
          attached,
          undone,
          newCode,
          cited: cited.map((p) => codes.get(p)).filter((c) => c !== undefined),
        },
        this.#settings(conversation.projectId).language,
      ),
    )
    this.#executions.add(execution)
    void execution.finally(() => this.#executions.delete(execution))
    return this.#publish(id)
  }

  /** Stops the agent's current turn. */
  cancel(id: string): Conversation {
    const conversation = this.get(id)
    const turn = this.#turns.get(id)
    if (!turn) throw conflict('chatNotAnswering')
    turn.abort()
    return conversation
  }

  /** Answers the question the agent asked in the thread. */
  answer(id: string, eventId: number, input: AnswerChatQuestionBody): ChatEvent {
    const body = AnswerChatQuestionBody.parse(input)
    const event = this.#event(id, eventId)
    if (!event.question) throw notFound('questionNotFound')
    if (event.question.answer !== undefined) throw conflict('questionAlreadyAnswered')
    const pending = this.#pending.get(eventId)
    if (!pending) {
      throw conflict('chatQuestionStale')
    }
    const choice = Array.isArray(body.answer) ? body.answer.join(', ') : body.answer
    const answer = body.details?.trim()
      ? this.#texts(this.#row(id).projectId).answerDetails(choice, body.details.trim())
      : choice

    const updated = this.#updateEvent(eventId, { question: { ...event.question, answer } })
    this.#pending.delete(eventId)
    if (!this.#hasPending(id) && this.#turns.has(id)) {
      this.#update(id, { status: 'running' })
      this.#publish(id)
    }
    pending.resolve(answer)
    return updated
  }

  /**
   * Undoes a change of the agent: deletes the ticket it created, or puts back the title, body
   * and column it changed. Refused when the ticket changed since, so as not to lose that change.
   */
  async undo(id: string, eventId: number): Promise<ChatEvent> {
    const conversation = this.get(id)
    const event = this.#event(id, eventId)
    if (event.settings) return this.#undoSettings(id, eventId)
    const action = event.ticket
    if (!action) throw notFound('ticketChangeNotFound')
    if (action.undone) throw conflict('changeAlreadyUndone')
    const projectId = action.projectId ?? conversation.projectId

    const current = await this.tickets.get(projectId, action.ticketId).catch((error: unknown) => {
      if (error instanceof HttpError && error.statusCode === 404) return undefined
      throw error
    })
    // Compared by content: undoing a later change puts back the state an earlier one left.
    if (current && !sameContent(current, action.after)) {
      throw conflict('ticketChangedSince', { ticket: action.ticketId })
    }
    if (action.type === 'created') {
      if (current) await this.tickets.delete(projectId, action.ticketId)
    } else {
      const before = action.before!
      if (!current) throw notFound('ticketNotFound')
      await this.tickets.update(projectId, action.ticketId, {
        title: before.title,
        body: before.body,
        ...(before.status !== current.status && {
          status: before.status,
          position: 'end' as const,
        }),
      })
    }

    const where = projectId === conversation.projectId ? '' : ` of the project ${projectId}`
    const ticket = `#${action.ticketId} “${action.after.title}”${where}`
    const notes = this.#undone.get(id) ?? []
    notes.push(
      action.type === 'created'
        ? `the creation of the ticket ${ticket} (deleted)`
        : `your change of the ticket ${ticket} (put back as before)`,
    )
    this.#undone.set(id, notes)
    const updated = this.#updateEvent(eventId, { ticket: { ...action, undone: true } })
    this.#publish(id)
    return updated
  }

  /** Undoes a change of the settings; read from the row, where the secrets are in clear. */
  async #undoSettings(id: string, eventId: number): Promise<ChatEvent> {
    const action = this.db
      .select({ settings: conversationEvents.settings })
      .from(conversationEvents)
      .where(eq(conversationEvents.id, eventId))
      .get()!.settings!
    if (action.undone) throw conflict('changeAlreadyUndone')
    const note = await this.settingsTools.undo(this.#owner(id), action)
    const notes = this.#undone.get(id) ?? []
    notes.push(note)
    this.#undone.set(id, notes)
    const updated = this.#updateEvent(eventId, { settings: { ...action, undone: true } })
    this.#publish(id)
    return updated
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────

  /** After a restart, no agent is answering any more. */
  recover() {
    const stale = this.db
      .select()
      .from(conversations)
      .where(inArray(conversations.status, ['running', 'waiting_input']))
      .all()
    for (const row of stale) {
      this.#emit(row.id, 'status', this.#texts(row.projectId).chatInterrupted)
      this.#update(row.id, { status: 'idle' })
      this.#publish(row.id)
    }
  }

  async shutdown() {
    this.#closing = true
    for (const turn of this.#turns.values()) turn.abort()
    await Promise.allSettled(this.#executions)
    for (const id of [...this.#agents.keys()]) this.#stop(id)
  }

  /** Conversations whose agent process is open. */
  openSessions(): number {
    return this.#agents.size
  }

  /** Project of each conversation whose agent process is open (one entry per conversation). */
  openSessionProjects(): string[] {
    return [...this.#agents.values()].map((agent) => agent.projectId)
  }

  /** A conversation's agent runs on the harness, or is starting. */
  usesHarness(agent: HarnessId): boolean {
    const ids = new Set([...this.#agents.keys(), ...this.#turns.keys()])
    return [...ids].some((id) => this.#exists(id) && this.#row(id).agent === agent)
  }

  // ── Agent turn ───────────────────────────────────────────────────────────

  async #turn(id: string, buildPrompt: PromptBuilder) {
    const controller = new AbortController()
    this.#turns.set(id, controller)
    try {
      const codes = await this.#syncCode(id)
      const newCode: ChatCode[] = []
      for (const code of codes.values()) {
        const key = `${id}:${code.projectId}`
        const previous = this.#commits.get(key)
        if (previous && previous !== code.commit) newCode.push(code)
        this.#commits.set(key, code.commit)
      }
      const message = buildPrompt(codes, newCode)
      controller.signal.throwIfAborted()
      let live = this.#agents.get(id)
      let prompt = message
      if (!live) {
        const opened = await this.#open(id, controller.signal)
        if (opened.fresh) prompt = firstMessage(opened.systemPrompt, message)
        live = { projectId: this.#row(id).projectId, session: opened.session }
        this.#agents.set(id, live)
      }
      clearTimeout(live.timer)
      await live.session.prompt(prompt, controller.signal)
    } catch (error) {
      // Deleted conversation: nothing left to report to.
      if (this.#closing || !this.#exists(id)) return
      if (controller.signal.aborted) {
        this.#emit(id, 'status', this.#texts(this.#row(id).projectId).chatStopped)
      } else {
        this.log.error({ err: error, conversation: id }, 'chat agent failed')
        this.#emit(id, 'error', (error as Error).message)
        // The next message starts a new process, which resumes the session.
        this.#stop(id)
      }
    } finally {
      this.#turns.delete(id)
      this.#rejectPending(id, new Error('Turn finished'))
      if (!this.#closing && this.#exists(id)) {
        this.#update(id, { status: 'idle' })
        this.#publish(id)
        this.#scheduleIdle(id)
      }
    }
  }

  /**
   * Brings the copies of the code to the remote's main branch before a turn: the conversation's
   * project (its failure stops the turn) and the projects cited (a failure is only reported).
   */
  async #syncCode(id: string): Promise<Map<string, ChatCode>> {
    const row = this.#row(id)
    const codes = new Map<string, ChatCode>()
    const results = await Promise.allSettled(
      [row.projectId, ...this.#linked(row)].map((p) => this.#syncProject(id, p)),
    )
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        codes.set(result.value.projectId, result.value)
      } else if (index === 0) {
        throw result.reason
      } else {
        const name = this.projects.get(this.#linked(row)[index - 1]!).name
        const message = (result.reason as Error).message
        this.#emit(id, 'error', this.#texts(row.projectId).codeNotUpdated(name, message))
      }
    })
    return codes
  }

  /**
   * Syncs a project's copy (one sync at a time per project, shared by its conversations), and
   * says in the thread which commit the agent reads when it changes. A failed fetch keeps the
   * last commit fetched.
   */
  async #syncProject(id: string, projectId: string): Promise<ChatCode> {
    const project = this.projects.get(projectId)
    let sync = this.#syncs.get(project.id)
    if (!sync) {
      sync = this.workspaces.syncChatCheckout(project)
      this.#syncs.set(project.id, sync)
      void sync.finally(() => this.#syncs.delete(project.id)).catch(() => undefined)
    }
    const checkout = await sync
    const own = projectId === this.#row(id).projectId
    const texts = this.#texts(this.#row(id).projectId)
    const label = own ? undefined : project.name
    const at = `${checkout.base} (${checkout.commit.slice(0, 7)})`
    if (checkout.fetchError) {
      this.#emit(id, 'status', texts.remoteUnreachable(label, at, checkout.fetchError))
    } else if (this.#commits.get(`${id}:${projectId}`) !== checkout.commit) {
      this.#emit(id, 'status', texts.codeRead(label, at))
    }
    if (own) await this.#installSkills(id, project, checkout.dir)
    return { projectId, name: project.name, ...pickCode(checkout) }
  }

  /**
   * Installs the chat skills of the project in its checkout after the sync, in the folder of the
   * conversation's harness. The checkout is shared: the other harnesses' folders stay. A
   * failure does not stop the turn.
   */
  async #installSkills(id: string, project: Project, dir: string) {
    const texts = this.#texts(project.id)
    try {
      const owner = this.projects.ownerOf(project.id) ?? DEFAULT_USER_ID
      const { installed, shadowed } = await this.skills
        .of(owner)
        .installFor(dir, project.skills, 'chat', this.#row(id).agent, { keepOtherDirs: true })
      const summary = JSON.stringify({ installed, shadowed })
      // Said once, and again when it changes: the skills are reinstalled at every turn.
      if (this.#skillSummaries.get(id) === summary) return
      this.#skillSummaries.set(id, summary)
      for (const skill of shadowed) {
        this.#emit(id, 'status', texts.skillShadowed(skill.name, skill.path))
      }
      if (installed.length) {
        this.#emit(id, 'status', texts.skillsInstalled(installed.join(', ')))
      }
    } catch (error) {
      this.log.error({ err: error, conversation: id }, 'chat skills not installed')
      this.#emit(id, 'error', texts.skillsFailed((error as Error).message))
    }
  }

  /** Projects cited in the conversation that still exist. */
  #linked(row: ConversationRow): string[] {
    const known = new Set(this.#projects(row.projectId).map((p) => p.id))
    return row.linkedProjects.filter((p) => known.has(p) && p !== row.projectId)
  }

  /** Starts the agent: resumes its session if it has one, else a new one with the system prompt. */
  async #open(id: string, signal: AbortSignal) {
    const row = this.#row(id)
    const project = this.projects.get(row.projectId)
    const systemPrompt = chatSystemPrompt(project, this.#settings(project.id).language)
    if (row.sessionId) {
      try {
        const session = await this.runner.open(this.#context(row, project, row.sessionId), signal)
        return { session, fresh: false, systemPrompt }
      } catch (error) {
        if (signal.aborted) throw error
        const message = (error as Error).message
        this.#emit(id, 'status', this.#texts(project.id).sessionNotResumed(message))
      }
    }
    const session = await this.runner.open(this.#context(row, project), signal)
    return { session, fresh: true, systemPrompt }
  }

  #context(row: ConversationRow, project: Project, resumeSessionId?: string): ChatAgentContext {
    // The harness counts the cost of its process: added to what earlier processes cost.
    const baseCost = row.costUsd ?? 0
    return {
      agent: row.agent,
      cwd: this.workspaces.chatDir(project.id),
      additionalDirectories: this.#linked(row).map((p) => this.workspaces.chatDir(p)),
      env: {
        ...agentEnv(),
        ...this.accounts.env(this.projects.ownerOf(project.id) ?? DEFAULT_USER_ID),
      },
      mcpUrl: `${this.config.internalUrl}/mcp/chat/${row.mcpToken}`,
      mcpServers: enabledMcpServers(
        this.#settings(project.id).mcpServers,
        project.mcpServers,
        'chat',
      ),
      model: row.model || undefined,
      effort: effortFor(row.agent, row.effort as Effort) || undefined,
      resumeSessionId,
      locale: this.#settings(project.id).language,
      emit: (kind, text, tool) => this.#emitAgent(row.id, kind, text, tool),
      setSessionId: (sessionId) => this.#update(row.id, { sessionId }),
      setCost: (usd) => {
        if (!this.#exists(row.id)) return
        this.#update(row.id, { costUsd: baseCost + usd })
        this.#publish(row.id)
      },
      addUsage: (usage) => this.#recordUsage(row.id, usage),
      ask: (input) => this.#ask(row.id, input),
    }
  }

  /** One row per turn, so a conversation spanning days is filed under the right ones. */
  #recordUsage(id: string, usage: TokenUsage) {
    const row = this.db.select().from(conversations).where(eq(conversations.id, id)).get()
    if (!row) return
    this.db
      .insert(conversationUsage)
      .values({
        conversationId: id,
        projectId: row.projectId,
        agent: row.agent,
        model: row.model,
        inputTokens: usage.input,
        outputTokens: usage.output,
        cacheReadTokens: usage.cacheRead,
        cacheWriteTokens: usage.cacheWrite,
        thoughtTokens: usage.thought,
      })
      .run()
  }

  /** Stops the agent's process after a while without messages. */
  #scheduleIdle(id: string) {
    const live = this.#agents.get(id)
    if (!live) return
    clearTimeout(live.timer)
    live.timer = setTimeout(() => {
      if (!this.#turns.has(id)) this.#stop(id)
    }, IDLE_MS)
    live.timer.unref()
  }

  /** Stops the current turn and the agent's process. */
  #stop(id: string) {
    this.#turns.get(id)?.abort()
    const live = this.#agents.get(id)
    if (!live) return
    clearTimeout(live.timer)
    live.session.close()
    this.#agents.delete(id)
  }

  #ask(id: string, input: AskInput): Promise<string> {
    const signal = this.#turns.get(id)?.signal
    if (!signal || signal.aborted) return Promise.reject(new Error('Question abandoned'))
    const question: ChatQuestion = {
      header: input.header,
      options: input.options,
      multiSelect: input.multiSelect,
    }
    const event = this.#emit(id, 'question', input.question, undefined, { question })
    this.#update(id, { status: 'waiting_input' })
    this.#publish(id)
    return new Promise<string>((resolve, reject) => {
      this.#pending.set(event.id, { conversationId: id, resolve, reject })
      signal.addEventListener(
        'abort',
        () => {
          this.#pending.delete(event.id)
          reject(new Error('Question abandoned'))
        },
        { once: true },
      )
    })
  }

  #hasPending(id: string) {
    return [...this.#pending.values()].some((p) => p.conversationId === id)
  }

  #rejectPending(id: string, error: Error) {
    for (const [eventId, pending] of this.#pending) {
      if (pending.conversationId !== id) continue
      this.#pending.delete(eventId)
      pending.reject(error)
    }
  }

  // ── Platform MCP tools ───────────────────────────────────────────────────

  async mcpListProjects(id: string): Promise<string> {
    const row = this.#row(id)
    const linked = this.#linked(row)
    const lines = await Promise.all(
      this.#projects(row.projectId).map(async (p) => {
        const role =
          p.id === row.projectId
            ? 'project of the conversation'
            : linked.includes(p.id)
              ? `cited, code in ${this.workspaces.chatDir(p.id)}`
              : 'project_code to read its code'
        const count = await this.tickets
          .list(p.id)
          .then((t) => `${t.length} ticket${t.length > 1 ? 's' : ''}`)
          .catch(() => 'tickets unavailable')
        return `- ${p.name} (project: "${p.id}") · branch ${p.defaultBranch} · ${count} · ${role}`
      }),
    )
    return lines.join('\n')
  }

  /** Syncs another project's copy for the agent; the project is then synced at every turn. */
  async mcpProjectCode(id: string, projectId: string): Promise<string> {
    const project = this.#project(id, projectId)
    const row = this.#row(id)
    if (project.id !== row.projectId && !row.linkedProjects.includes(project.id)) {
      this.#update(id, { linkedProjects: [...row.linkedProjects, project.id] })
      this.#emit(id, 'status', this.#texts(row.projectId).readsProject(project.name))
      this.#publish(id)
    }
    const code = await this.#syncProject(id, project.id)
    this.#commits.set(`${id}:${project.id}`, code.commit)
    return (
      `Copy of the code of ${project.name} at ${code.base} (${code.commit.slice(0, 7)}): ${code.dir}\n` +
      'It is updated before each of your turns. Read it without changing anything in it.'
    )
  }

  /** Tickets by column, each titled with its id (the `status` of the other tools). */
  async mcpListTickets(id: string, status?: ColumnId, project?: string): Promise<string> {
    const projectId = this.#target(id, project)
    const { workflow } = this.projects.get(projectId)
    // Archived tickets are off the board; `get_ticket` still reads them.
    const tickets = (await this.tickets.list(projectId)).filter((t) => !t.archivedAt)
    const open = new Set(chatColumns(workflow).map((c) => c.id))
    const lines = workflow.columns
      .filter((c) => !status || c.id === status)
      .flatMap((column) => {
        const title = `${this.#title(projectId, column.id)} (status: "${column.id}"${open.has(column.id) ? ', open to the chat agent' : ''})`
        const inColumn = tickets
          .filter((t) => t.status === column.id)
          .sort((a, b) => a.position - b.position)
        if (!inColumn.length) return status ? [`${title}: no ticket`] : [`## ${title}`]
        return [`## ${title}`, ...inColumn.map((t) => `- #${t.id} ${t.title}`)]
      })
    return lines.join('\n') || 'No ticket in this project.'
  }

  async mcpGetTicket(id: string, ticketId: TicketId, project?: string): Promise<string> {
    const projectId = this.#target(id, project)
    return ticketText(
      this.tickets,
      this.forge,
      projectId,
      await this.tickets.get(projectId, ticketId),
    )
  }

  mcpGetAttachment(
    id: string,
    ticketId: TicketId,
    name: string,
    project?: string,
  ): Promise<AttachmentContent> {
    return attachmentContent(this.tickets, this.#target(id, project), ticketId, name)
  }

  async mcpCreateTicket(
    id: string,
    input: { title: string; body: string; status?: ColumnId; project?: string },
  ): Promise<string> {
    const projectId = this.#target(id, input.project)
    const status = input.status ?? chatDefaultColumn(this.projects.get(projectId))
    if (!status) {
      throw new HttpError(403, 'chatNoOpenColumn')
    }
    this.#assertOpen(projectId, status)
    const ticket = await this.tickets.create(projectId, {
      title: input.title,
      body: input.body,
      status,
    })
    this.#recordAction(id, {
      type: 'created',
      projectId,
      ticketId: ticket.id,
      after: snapshot(ticket),
    })
    return `Ticket #${ticket.id} created in ${this.#title(projectId, ticket.status)}${this.#inProject(id, projectId)}.`
  }

  async mcpUpdateTicket(
    id: string,
    input: { id: TicketId; title?: string; body?: string; status?: ColumnId; project?: string },
  ): Promise<string> {
    const projectId = this.#target(id, input.project)
    const before = await this.tickets.get(projectId, input.id)
    const move = input.status !== undefined && input.status !== before.status
    if (move && !this.#isOpen(projectId, before.status)) {
      throw new HttpError(403, 'chatTicketLocked', {
        ticket: before.id,
        column: this.#title(projectId, before.status),
      })
    }
    if (move) this.#assertOpen(projectId, input.status!)
    const patch = {
      ...(input.title !== undefined && input.title !== before.title && { title: input.title }),
      ...(input.body !== undefined && input.body !== before.body && { body: input.body }),
      ...(move && {
        status: input.status,
        position: 'end' as const,
      }),
    }
    if (!Object.keys(patch).length) return `Nothing to update on the ticket #${before.id}.`
    const after = await this.tickets.update(projectId, before.id, patch)
    this.#recordAction(id, {
      type: 'updated',
      projectId,
      ticketId: after.id,
      before: snapshot(before),
      after: snapshot(after),
    })
    return `Ticket #${after.id} updated${this.#inProject(id, projectId)}.`
  }

  /** What the settings tools of the conversation reach: its project owner's. */
  settingsScope(id: string): SettingsScope {
    return {
      owner: this.#owner(id),
      project: (project) => this.projects.get(this.#target(id, project)),
      record: (change, text) => this.#recordSettings(id, change, text),
    }
  }

  /** Owner of the conversation's project. */
  #owner(id: string): string {
    return this.projects.ownerOf(this.#row(id).projectId) ?? DEFAULT_USER_ID
  }

  #recordSettings(id: string, change: SettingsChange, text: string) {
    const settings = { ...change, undone: false } as ChatSettingsAction
    this.#emit(id, 'settings', text, undefined, { settings })
    this.#publish(id)
  }

  /** Column open to the chat agent. */
  #isOpen(projectId: string, status: ColumnId): boolean {
    return Boolean(findColumn(this.projects.get(projectId).workflow, status)?.chat)
  }

  #assertOpen(projectId: string, status: ColumnId) {
    if (this.#isOpen(projectId, status)) return
    const open = chatColumns(this.projects.get(projectId).workflow).map((c) => `"${c.id}"`)
    throw new HttpError(403, 'chatColumnClosed', { column: status, open: open.join(', ') })
  }

  /** Title of a column of the project, in the agents' language. */
  #title(projectId: string, status: ColumnId): string {
    const column = findColumn(this.projects.get(projectId).workflow, status)
    return column ? columnTitle(column, this.#settings(projectId).language) : status
  }

  /** Project a ticket tool aims at: the one given, else the conversation's. */
  #target(id: string, project?: string): string {
    return project ? this.#project(id, project).id : this.#row(id).projectId
  }

  /** Settings of the project's owner: language, models and MCP servers of the chat agent. */
  #settings(projectId: string): Settings {
    return this.settings.forUser(this.projects.ownerOf(projectId) ?? DEFAULT_USER_ID)
  }

  /** What the platform writes in the project's conversations, in the agents' language. */
  #texts(projectId: string): ThreadTexts {
    return threadTexts(this.#settings(projectId).language)
  }

  /** The projects a conversation can reach: its owner's. */
  #projects(projectId: string): Project[] {
    return this.projects.list(this.projects.ownerOf(projectId))
  }

  /** Project a tool of the conversation aims at; another user's is unknown to it. */
  #project(id: string, projectId: string): Project {
    const owner = this.projects.ownerOf(this.#row(id).projectId)
    if (owner === undefined || this.projects.ownerOf(projectId) !== owner) {
      throw notFound('chatProjectNotFound', { project: projectId })
    }
    return this.projects.get(projectId)
  }

  #inProject(id: string, projectId: string): string {
    return projectId === this.#row(id).projectId ? '' : ` in ${this.projects.get(projectId).name}`
  }

  #recordAction(id: string, action: Omit<ChatTicketAction, 'undone'>) {
    const title = action.after.title
    this.#emit(id, 'ticket', title, undefined, { ticket: { ...action, undone: false } })
    this.#publish(id)
  }

  // ── Internal ─────────────────────────────────────────────────────────────

  /** Tickets attached to a message; unknown ones are left out. */
  async #attached(projectId: string, ids: TicketId[]): Promise<Ticket[]> {
    if (!ids.length) return []
    const tickets = await this.tickets.list(projectId)
    return ids.map((id) => tickets.find((t) => t.id === id)).filter((t) => t !== undefined)
  }

  /** Position at the end of a column. */
  /** Model of the project's first profile for this harness, else the application's. */
  #model(project: Project, agent: Conversation['agent']): string {
    const role = chatRole(project)
    const forRole = role && project.defaultAgents[role] === agent ? project.models[role] : ''
    return forRole || this.#settings(project.id).harnessModels[agent] || ''
  }

  /** Same rule as the model, for the reasoning effort. */
  #effort(project: Project, agent: Conversation['agent']): Effort {
    const role = chatRole(project)
    const forRole = role && project.defaultAgents[role] === agent ? project.efforts[role] : ''
    return (
      effortFor(agent, forRole) ||
      effortFor(agent, this.#settings(project.id).harnessEfforts[agent])
    )
  }

  #toConversation(row: ConversationRow): Conversation {
    return toConversation(row, this.#ticketCounts([row.id]).get(row.id) ?? 0)
  }

  /** Tickets created or changed in each conversation, changes undone excluded. */
  #ticketCounts(ids: string[]): Map<string, number> {
    const counts = new Map<string, number>()
    if (!ids.length) return counts
    const rows = this.db
      .select({
        conversationId: conversationEvents.conversationId,
        ticket: conversationEvents.ticket,
      })
      .from(conversationEvents)
      .where(
        and(inArray(conversationEvents.conversationId, ids), eq(conversationEvents.kind, 'ticket')),
      )
      .all()
    const seen = new Set<string>()
    for (const { conversationId, ticket } of rows) {
      if (!ticket || ticket.undone) continue
      const key = `${conversationId}:${ticket.projectId ?? ''}:${ticket.ticketId}`
      if (seen.has(key)) continue
      seen.add(key)
      counts.set(conversationId, (counts.get(conversationId) ?? 0) + 1)
    }
    return counts
  }

  #row(id: string): ConversationRow {
    const row = this.db.select().from(conversations).where(eq(conversations.id, id)).get()
    if (!row) throw notFound('conversationNotFound')
    return row
  }

  #exists(id: string): boolean {
    return Boolean(
      this.db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.id, id))
        .get(),
    )
  }

  #update(id: string, patch: Partial<ConversationRow>) {
    this.db.update(conversations).set(patch).where(eq(conversations.id, id)).run()
  }

  #publish(id: string): Conversation {
    const conversation = this.get(id)
    this.events.publish({ type: 'conversation.updated', conversation })
    return conversation
  }

  /** Thread entry from the agent; ticket changes are shown as cards, not as tool lines. */
  #emitAgent(id: string, kind: RunEventKind, text: string, tool?: string) {
    if (kind === 'mcp' && tool && CARD_TOOLS.has(tool)) return
    // The conversation may have been deleted while its agent was stopping.
    if (!this.#exists(id)) return
    this.#emit(id, kind, text, tool)
  }

  #emit(
    id: string,
    kind: ChatEventKind,
    text: string,
    tool?: string,
    data: Partial<Pick<EventRow, 'ticket' | 'settings' | 'question'>> = {},
  ): ChatEvent {
    if (!this.#exists(id)) throw notFound('conversationNotFound')
    const row = this.db
      .insert(conversationEvents)
      .values({ conversationId: id, kind, text, tool, ...data })
      .returning()
      .get()
    const event = toEvent(row)
    this.events.publish({ type: 'conversation.event', event })
    return event
  }

  #event(id: string, eventId: number): ChatEvent {
    const row = this.db
      .select()
      .from(conversationEvents)
      .where(and(eq(conversationEvents.id, eventId), eq(conversationEvents.conversationId, id)))
      .get()
    if (!row) throw notFound('conversationEntryNotFound')
    return toEvent(row)
  }

  #updateEvent(
    eventId: number,
    patch: Pick<Partial<EventRow>, 'ticket' | 'settings' | 'question'>,
  ): ChatEvent {
    const row = this.db
      .update(conversationEvents)
      .set(patch)
      .where(eq(conversationEvents.id, eventId))
      .returning()
      .get()!
    const event = toEvent(row)
    this.events.publish({ type: 'conversation.event', event })
    return event
  }
}

const now = () => new Date().toISOString()

/** Profile whose harness and model the chat agent takes: spec, else the workflow's first one. */
function chatRole(project: Project): string | undefined {
  return 'spec' in project.defaultAgents ? 'spec' : workflowRoles(project.workflow)[0]
}

/** Undefined: the project names no harness, the first ready one is taken. */
function chatHarness(project: Project): HarnessId | undefined {
  const role = chatRole(project)
  return (role && project.defaultAgents[role]) || Object.values(project.defaultAgents)[0]
}

const sameContent = (ticket: Ticket, state: TicketSnapshot) =>
  ticket.title === state.title && ticket.body === state.body && ticket.status === state.status

function pickCode({ dir, base, commit }: ChatCheckout) {
  return { dir, base, commit }
}

function snapshot(ticket: Ticket): TicketSnapshot {
  return {
    title: ticket.title,
    body: ticket.body,
    status: ticket.status,
  }
}

/** Passage of `text` around the first occurrence of `needle` (lower case), on one line. */
function snippet(text: string, needle: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const at = flat.toLowerCase().indexOf(needle)
  if (at === -1) return flat.slice(0, SNIPPET_CONTEXT * 2)
  const start = Math.max(0, at - SNIPPET_CONTEXT)
  const end = Math.min(flat.length, at + needle.length + SNIPPET_CONTEXT)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}

function toConversation(row: ConversationRow, ticketCount: number): Conversation {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    agent: row.agent,
    model: row.model || undefined,
    effort: row.effort || undefined,
    status: row.status,
    linkedProjectIds: row.linkedProjects,
    pinned: row.pinned,
    ticketCount,
    costUsd: row.costUsd ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function toEvent(row: EventRow): ChatEvent {
  return {
    id: row.id,
    conversationId: row.conversationId,
    kind: row.kind,
    text: row.text,
    tool: row.tool ?? undefined,
    ticket: row.ticket ?? undefined,
    settings: row.settings ? publicSettingsAction(row.settings) : undefined,
    question: row.question ?? undefined,
    at: row.at,
  }
}
