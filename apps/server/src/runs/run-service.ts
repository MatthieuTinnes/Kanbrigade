import {
  ACTIVE_RUN_STATUSES,
  AGENT_LABELS,
  AnswerQuestionBody,
  effortFor,
  type Effort,
  DEFAULT_USER_ID,
  type Settings,
  DEV_TOOLS,
  enabledMcpServers,
  findColumn,
  findProfile,
  prNumber,
  resolveGitSettings,
  resolveRolePrompt,
  StartRunBody,
  ticketColumnProblem,
  TransitionBody,
  AgentKind,
  type AgentProfile,
  type AgentQuestion,
  type AgentRole,
  type AgentRun,
  type AgentRunStatus,
  type DevToolId,
  type GitSettings,
  type Locale,
  type McpServerConfig,
  type Project,
  type Review,
  RunAutomation,
  type RunSubject,
  type ReviewRemark,
  type RunEvent,
  type RunEventKind,
  type Ticket,
  type TicketId,
  type TokenUsage,
  type TransitionResult,
} from '@kanbrigade/shared'
import { and, asc, desc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm'
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core'
import type { FastifyBaseLogger } from 'fastify'
import { agentEnv } from '../agents/agent-env.js'
import type { Accounts } from '../accounts/accounts.js'
import type { AgentRunContext, AgentRunner, AskInput } from '../agents/agent-runner.js'
import { platformMcpServer } from '../agents/mcp-servers.js'
import {
  automationPrompt,
  initialPrompt,
  resumePrompt,
  reworkInstructions,
  runBranch,
  systemPrompt,
} from '../agents/prompts.js'
import { threadTexts, type ThreadTexts } from '../agents/thread-texts.js'
import { TmuxSessions } from '../agents/tmux.js'
import type { Config } from '../config.js'
import type { Db } from '../db/client.js'
import { agentCommits, agentRuns, questions, reviews, runEvents } from '../db/schema.js'
import { runAccess, runSubject } from './run-subject.js'
import type { DevApkService } from '../apks/dev-apk-service.js'
import type { DevToolService } from '../dev-tools/dev-tool-service.js'
import type { EventBus } from '../events/event-bus.js'
import { secretToken, shortId } from '../lib/ids.js'
import type { CommitInfo } from '../forges/forge-client.js'
import type { ForgeService } from '../forges/forge-service.js'
import type { HarnessService } from '../harnesses/harness-service.js'
import {
  attachmentContent,
  ticketListText,
  ticketText,
  type AttachmentContent,
} from '../mcp/ticket-tools.js'
import { badRequest, conflict, httpError, HttpError, notFound } from '../lib/http-error.js'
import { KeyedQueue } from '../lib/keyed-queue.js'
import type { ProjectService } from '../projects/project-service.js'
import type { Workspaces } from '../projects/workspaces.js'
import type { SettingsService } from '../settings/settings-service.js'
import type { SkillLibraries } from '../skills/skill-service.js'
import type { TicketService } from '../tickets/ticket-service.js'

type RunRow = typeof agentRuns.$inferSelect
type QuestionRow = typeof questions.$inferSelect

const SYNC_POLL_MS = 5_000

interface PendingAnswer {
  runId: string
  resolve(answer: string): void
  reject(error: Error): void
}

/** Question from the `ask_user` MCP tool whose answer will go out on the agent's next turn. */
interface DeferredQuestion {
  question: string
  answer: Promise<string>
}

export interface RunFilter {
  projectId?: string
  /** Only the runs of these projects (a user's). */
  projectIds?: readonly string[]
  ticketId?: number
  status?: readonly AgentRunStatus[]
  limit?: number
}

/**
 * Agent runs: persistent queue in SQLite, async run over ACP or sync run in tmux,
 * questions to the user and session resumption.
 */
export class RunService {
  readonly #controllers = new Map<string, AbortController>()
  readonly #pendingAnswers = new Map<string, PendingAnswer>()
  /** Answer to pass on to a session resumed after a server restart. */
  readonly #resumePrompts = new Map<string, string>()
  readonly #deferred = new Map<string, DeferredQuestion[]>()
  readonly #syncMonitors = new Map<string, NodeJS.Timeout>()
  readonly #executions = new Set<Promise<void>>()
  /** Execution of each run started by `schedule`, until it ends. */
  readonly #executionsById = new Map<string, Promise<void>>()
  /** Tickets moved by a transition, whose column must not auto-start its agent. */
  readonly #manualMoves = new Set<string>()
  readonly #runners: Map<string, AgentRunner>
  /** Tickets the runs create, one at a time per run: their number is limited. */
  readonly #creations = new KeyedQueue()
  /** Server shutting down: nothing starts or writes to the database anymore. */
  #closing = false

  constructor(
    private readonly db: Db,
    private readonly events: EventBus,
    private readonly projects: ProjectService,
    private readonly tickets: TicketService,
    private readonly forge: Pick<ForgeService, 'summary' | 'pullRequestText'>,
    private readonly workspaces: Workspaces,
    private readonly settings: SettingsService,
    /** The harness and forge accounts of each project's owner. */
    private readonly accounts: Pick<Accounts, 'env'>,
    private readonly tmux: TmuxSessions,
    private readonly harnesses: Pick<HarnessService, 'installed'>,
    private readonly devTools: Pick<
      DevToolService,
      'ready' | 'ensure' | 'get' | 'installVersions' | 'packageManager' | 'androidSdk'
    >,
    private readonly devApks: Pick<DevApkService, 'publish'>,
    private readonly skills: Pick<SkillLibraries, 'of'>,
    private readonly config: Pick<Config, 'internalUrl'>,
    runners: AgentRunner[],
    private readonly log: FastifyBaseLogger,
    /** A disabled user's runs wait in the queue. */
    private readonly users: { isDisabled(userId: string): boolean } = { isDisabled: () => false },
  ) {
    this.#runners = new Map(runners.map((r) => [r.kind, r]))
    projects.setStats({
      runningCount: (projectId) => this.#count(projectId, ['queued', 'running']),
      questionCount: (projectId) => this.pendingQuestions(projectId).length,
      activeCount: (projectId) => this.#count(projectId, ACTIVE_RUN_STATUSES),
    })
    tickets.onStatusChange((projectId, ticket) => void this.#autoStart(projectId, ticket))
  }

  // ── Reading ──────────────────────────────────────────────────────────────

  list(filter: RunFilter = {}): AgentRun[] {
    const where: SQL[] = []
    if (filter.projectId) where.push(eq(agentRuns.projectId, filter.projectId))
    if (filter.projectIds) where.push(inArray(agentRuns.projectId, [...filter.projectIds]))
    if (filter.ticketId) where.push(eq(agentRuns.ticketId, filter.ticketId))
    if (filter.status?.length) where.push(inArray(agentRuns.status, filter.status))
    return this.db
      .select()
      .from(agentRuns)
      .where(and(...where))
      .orderBy(desc(agentRuns.createdAt))
      .limit(filter.limit ?? 200)
      .all()
      .map(toRun)
  }

  get(id: string): AgentRun {
    return toRun(this.#row(id))
  }

  /** Project of a run; undefined if the run does not exist. */
  projectOfRun(id: string): string | undefined {
    return this.db
      .select({ projectId: agentRuns.projectId })
      .from(agentRuns)
      .where(eq(agentRuns.id, id))
      .get()?.projectId
  }

  /** Project of a question's run; undefined if the question does not exist. */
  projectOfQuestion(id: string): string | undefined {
    return this.db
      .select({ projectId: agentRuns.projectId })
      .from(questions)
      .innerJoin(agentRuns, eq(agentRuns.id, questions.runId))
      .where(eq(questions.id, id))
      .get()?.projectId
  }

  findByMcpToken(token: string): AgentRun | undefined {
    const row = this.db.select().from(agentRuns).where(eq(agentRuns.mcpToken, token)).get()
    return row && toRun(row)
  }

  runEvents(runId: string): RunEvent[] {
    this.#row(runId)
    return this.db
      .select()
      .from(runEvents)
      .where(eq(runEvents.runId, runId))
      .orderBy(asc(runEvents.id))
      .all()
      .map((e) => ({ ...e, tool: e.tool ?? undefined }))
  }

  /** Unanswered questions of the paused runs. */
  pendingQuestions(projectId?: string): AgentQuestion[] {
    const where = [isNull(questions.answer), eq(agentRuns.status, 'waiting_input')]
    if (projectId) where.push(eq(agentRuns.projectId, projectId))
    return this.#questions(and(...where))
  }

  runQuestions(runId: string): AgentQuestion[] {
    return this.#questions(eq(questions.runId, runId))
  }

  reviews(projectId: string, ticketId: number): Review[] {
    return this.db
      .select({ review: reviews, run: agentRuns })
      .from(reviews)
      .innerJoin(agentRuns, eq(reviews.runId, agentRuns.id))
      .where(and(eq(agentRuns.projectId, projectId), eq(agentRuns.ticketId, ticketId)))
      .orderBy(desc(reviews.createdAt))
      .all()
      .map(({ review, run }) => toReview(review, run))
  }

  /** Review a run submitted; undefined if it submitted none. */
  review(runId: string): Review | undefined {
    const row = this.db.select().from(reviews).where(eq(reviews.runId, runId)).get()
    return row && toReview(row, this.#row(runId))
  }

  /**
   * Latest review of a pull request, by an automation or on its ticket, with the commit it read.
   */
  latestReview(
    projectId: string,
    pr: number,
    ticketId?: number,
  ): { review: Review; sha?: string } | undefined {
    const onPr = sql`json_extract(${agentRuns.automation}, '$.pr.number') = ${pr}`
    const row = this.db
      .select({ review: reviews, run: agentRuns })
      .from(reviews)
      .innerJoin(agentRuns, eq(reviews.runId, agentRuns.id))
      .where(
        and(
          eq(agentRuns.projectId, projectId),
          ticketId ? or(onPr, eq(agentRuns.ticketId, ticketId)) : onPr,
        ),
      )
      .orderBy(desc(reviews.createdAt), desc(agentRuns.createdAt))
      .limit(1)
      .get()
    return row && { review: toReview(row.review, row.run), sha: row.run.startSha ?? undefined }
  }

  /** Last message of the run's agent, in full; undefined for an older run. */
  report(runId: string): string | undefined {
    return this.#row(runId).report ?? undefined
  }

  /**
   * Which of these commits of the project an agent made, even if they were rebased since. An agent
   * still at work may have pushed already: its commits are read in its worktree.
   */
  async agentCommits(projectId: string, commits: readonly CommitInfo[]): Promise<Set<string>> {
    if (!commits.length) return new Set()
    for (const run of this.list({ projectId, status: ACTIVE_RUN_STATUSES })) {
      await this.#recordCommits(this.#row(run.id))
    }
    const known = this.db
      .select()
      .from(agentCommits)
      .where(
        and(
          eq(agentCommits.projectId, projectId),
          or(
            inArray(
              agentCommits.sha,
              commits.map((c) => c.sha),
            ),
            inArray(
              agentCommits.signature,
              commits.map((c) => c.signature),
            ),
          ),
        ),
      )
      .all()
    const marks = new Set(known.flatMap((c) => [c.sha, c.signature]))
    return new Set(
      commits.filter((c) => marks.has(c.sha) || marks.has(c.signature)).map((c) => c.sha),
    )
  }

  // ── Start and queue ──────────────────────────────────────────────────────

  async start(projectId: string, ticketId: TicketId, input: StartRunBody): Promise<AgentRun> {
    const body = StartRunBody.parse(input)
    const project = this.projects.get(projectId)
    const ticket = await this.tickets.get(projectId, ticketId)
    const active = this.list({ projectId, ticketId, status: ACTIVE_RUN_STATUSES })
    if (active.length) {
      throw conflict('runAlreadyActive', { ticket: ticketId })
    }

    return this.#enqueue(project, body, { ticketId }, ticket.title)
  }

  /**
   * Launches the agent of an automation, on a pull request, on the project, or on the ticket the
   * pull request belongs to. Never a move on the board; always async: nobody sits in front of it.
   */
  startForAutomation(
    projectId: string,
    input: {
      subject: RunSubject
      title: string
      role: AgentRole
      /** Event and instructions (`automationRequest`). */
      request: string
      automation: RunAutomation
    },
  ): AgentRun {
    const project = this.projects.get(projectId)
    const { subject, title, role, request, automation } = input
    const ticketId = subject.kind === 'ticket' ? subject.ticketId : 0
    if (ticketId && this.list({ projectId, ticketId, status: ACTIVE_RUN_STATUSES }).length) {
      throw conflict('runAlreadyActive', { ticket: ticketId })
    }
    const target = subject.kind === 'ticket' ? undefined : subject
    const body = StartRunBody.parse({ role, mode: 'async' })
    const values = { ticketId, target, automation, instructions: request }
    return this.#enqueue(project, body, values, title)
  }

  #enqueue(
    project: Project,
    body: ReturnType<typeof StartRunBody.parse>,
    values: Pick<typeof agentRuns.$inferInsert, 'ticketId' | 'target' | 'automation'> & {
      instructions?: string
    },
    title: string,
  ): AgentRun {
    const profile = this.profile(project.id, body.role)
    const agent =
      body.agent ??
      project.defaultAgents[body.role] ??
      profile.harness ??
      Object.values(project.defaultAgents)[0] ??
      this.#firstReady(body.mode)
    if (!agent) throw new HttpError(422, 'noHarnessInstalled')
    this.#assertReady(agent, body.mode)

    const id = shortId()
    this.db
      .insert(agentRuns)
      .values({
        id,
        projectId: project.id,
        ticketTitle: title,
        agent,
        mode: body.mode,
        role: body.role,
        status: 'queued',
        instructions: body.instructions,
        ...values,
        model: body.model?.trim() || this.#model(project, body.role, agent),
        effort: effortFor(agent, body.effort) || this.#effort(project, body.role, agent),
        mcpToken: secretToken(),
      })
      .run()
    const run = this.#publishRun(id)
    void this.projects.publish(project.id)
    this.schedule()
    return run
  }

  /**
   * Moves the ticket to a column and launches the column's agent with the given options, or
   * relaunches it when the ticket is already there. An agent still running on the ticket is
   * stopped first. The agent starts before the move, so that the column's auto-start finds the
   * ticket busy; `run: false` moves the ticket without any agent.
   */
  async transition(
    projectId: string,
    ticketId: TicketId,
    input: TransitionBody,
  ): Promise<TransitionResult> {
    const { to, run } = TransitionBody.parse(input)
    const { workflow } = this.projects.get(projectId)
    let ticket = await this.tickets.get(projectId, ticketId)
    const target = findColumn(workflow, to)
    if (!target) throw badRequest('columnNotInWorkflow', { column: to })
    const role = run === false ? undefined : target.agent
    if (to === ticket.status && !role) return { ticket }

    await this.stopTicket(projectId, ticketId)

    let started: AgentRun | undefined
    if (run !== false && role) {
      // A ticket sent back after a blocking review gets the rework prompt.
      const text = run?.instructions?.trim()
      const sentBack = findColumn(workflow, ticket.status)?.onBlocking === to
      const instructions =
        text && sentBack ? reworkInstructions(text, this.#locale(projectId)) : text || undefined
      started = await this.start(projectId, ticketId, { ...run, role, instructions })
    }
    if (to !== ticket.status) {
      const key = `${projectId}:${ticketId}`
      this.#manualMoves.add(key)
      try {
        // At the end of the column, like a new ticket.
        ticket = await this.tickets.update(projectId, ticketId, { status: to, position: 'end' })
      } finally {
        this.#manualMoves.delete(key)
      }
    }
    return { ticket, run: started }
  }

  /**
   * Starts the pending runs, within the limit of parallel agents, and of each user's
   * (`maxRunsPerUser`, 0: none); the runs of a disabled user wait.
   */
  schedule() {
    if (this.#closing) return
    const { parallelism: limit, maxRunsPerUser } = this.settings.instance()
    const ownerOf = (projectId: string) => this.projects.ownerOf(projectId) ?? DEFAULT_USER_ID
    const perUser = new Map<string, number>()
    const runningRows = this.db
      .select({ projectId: agentRuns.projectId })
      .from(agentRuns)
      .where(and(eq(agentRuns.status, 'running'), eq(agentRuns.mode, 'async')))
      .all()
    for (const { projectId } of runningRows) {
      const owner = ownerOf(projectId)
      perUser.set(owner, (perUser.get(owner) ?? 0) + 1)
    }
    let running = runningRows.length
    const queued = this.db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.status, 'queued'))
      .orderBy(asc(agentRuns.createdAt))
      .all()

    for (const row of queued) {
      const owner = ownerOf(row.projectId)
      if (this.users.isDisabled(owner)) continue
      // The sync mode is interactive: it does not queue.
      if (row.mode === 'async') {
        const mine = perUser.get(owner) ?? 0
        if (running >= limit || (maxRunsPerUser > 0 && mine >= maxRunsPerUser)) continue
        running++
        perUser.set(owner, mine + 1)
      }
      this.#update(row.id, { status: 'running', startedAt: row.startedAt ?? now() })
      const run = this.#publishRun(row.id)
      const execution = row.mode === 'sync' ? this.#startSync(run) : this.#execute(run)
      this.#executions.add(execution)
      this.#executionsById.set(row.id, execution)
      void execution.finally(() => {
        this.#executions.delete(execution)
        this.#executionsById.delete(row.id)
      })
    }
  }

  /**
   * Stops the running agents without changing their status: on restart, `recover`
   * marks them interrupted, and a paused run will resume its session.
   */
  async shutdown() {
    this.#closing = true
    for (const timer of this.#syncMonitors.values()) clearInterval(timer)
    this.#syncMonitors.clear()
    for (const controller of this.#controllers.values()) controller.abort()
    await Promise.allSettled(this.#executions)
  }

  /** Puts the runs back into a consistent state after a server restart. */
  async recover() {
    for (const run of this.list({ status: ['running', 'waiting_input'] })) {
      if (run.mode === 'sync') {
        if (run.tmuxSession && (await this.tmux.has(run.tmuxSession))) {
          this.#monitorSync(run)
        } else {
          await this.#finish(run.id, 'interrupted', this.#texts(run.projectId).tmuxLost)
        }
      } else if (run.status === 'running') {
        await this.#finish(run.id, 'interrupted', this.#texts(run.projectId).interrupted)
      }
      // A paused async run will resume its session on the answer.
    }
    this.schedule()
  }

  /** Stops the ticket's active runs and waits for their end. */
  async stopTicket(projectId: string, ticketId: TicketId): Promise<void> {
    for (const active of this.list({ projectId, ticketId, status: ACTIVE_RUN_STATUSES })) {
      await this.cancel(active.id)
    }
  }

  /**
   * Stops a run and returns it once its end is recorded: returning it while still running
   * would let the caller overwrite the `cancelled` state the event bus already sent.
   */
  async cancel(id: string): Promise<AgentRun> {
    const run = this.get(id)
    if (!ACTIVE_RUN_STATUSES.includes(run.status)) throw conflict('runAlreadyFinished')
    this.#rejectPending(id, new Error('Run stopped'))
    const controller = this.#controllers.get(id)
    if (controller) {
      // `#execute` records the stop when the runner returns.
      controller.abort()
      await this.#executionsById.get(id)
    } else {
      if (run.tmuxSession) await this.tmux.kill(run.tmuxSession)
      await this.#finish(id, 'cancelled', this.#texts(run.projectId).cancelled)
    }
    return this.get(id)
  }

  /** The harness must be installed: a project may target a harness uninstalled since. */
  #isReady(agent: AgentKind, mode: AgentRun['mode']): boolean {
    return mode === 'sync'
      ? this.harnesses.installed(agent) !== undefined
      : (this.#runners.get(agent)?.isReady?.() ?? this.#runners.has(agent))
  }

  /** The first harness that can run in `mode`, for a project that names none. */
  #firstReady(mode: AgentRun['mode']): AgentKind | undefined {
    return AgentKind.options.find((agent) => this.#isReady(agent, mode))
  }

  #assertReady(agent: AgentKind, mode: AgentRun['mode']) {
    if (!this.#isReady(agent, mode)) {
      // 422 and not 409: the automatic start must not ignore it like a busy ticket.
      throw new HttpError(422, 'harnessNotInstalled', { harness: AGENT_LABELS[agent] })
    }
  }

  async #autoStart(projectId: string, ticket: Ticket) {
    // Checked before any await: the transition clears it once the move is done.
    if (this.#manualMoves.has(`${projectId}:${ticket.id}`)) return
    const project = this.projects.get(projectId)
    const column = findColumn(project.workflow, ticket.status)
    if (!column?.agent || !column.autoStart || !project.autoRun) return
    try {
      await this.start(projectId, ticket.id, { role: column.agent })
    } catch (error) {
      if (!(error instanceof HttpError && error.statusCode === 409)) {
        this.log.error({ err: error, ticket: ticket.id }, 'auto-start failed')
      }
    }
  }

  // ── Async run ────────────────────────────────────────────────────────────

  async #execute(run: AgentRun) {
    const controller = new AbortController()
    this.#controllers.set(run.id, controller)
    try {
      const runner = this.#runners.get(run.agent)
      if (!runner) throw new Error(this.#texts(run.projectId).unknownAgent(run.agent))
      const resume = this.#resumePrompts.get(run.id)
      this.#resumePrompts.delete(run.id)
      const { project, ticket, workdir } = await this.#prepare(run, resume !== undefined)
      const profile = this.#runProfile(run)
      controller.signal.throwIfAborted()
      if (!resume) await this.#installSkills(run, project, workdir)
      const setupError = resume
        ? undefined
        : await this.#setup(run, profile, project, workdir, controller.signal)
      const locale = this.#locale(project.id)
      if (!resume) this.#emit(run.id, 'status', threadTexts(locale).starting(run.role, workdir))
      const git = this.#git(project)
      const instructions = this.#row(run.id).instructions ?? undefined
      const firstPrompt = () =>
        ticket
          ? initialPrompt(profile, project, ticket, locale, instructions, setupError)
          : automationPrompt(profile, project, run, locale, instructions ?? '', setupError)

      const ctx: AgentRunContext = {
        run,
        access: profile.access,
        project,
        ticket,
        workdir,
        repoDir: this.workspaces.repoDir(project.id),
        env: await this.#agentEnv(project, git, workdir),
        prompt: resume ?? firstPrompt(),
        systemPrompt: systemPrompt(
          profile,
          run,
          git,
          locale,
          this.#rolePrompt(project, profile, locale),
        ),
        mcpUrl: this.#mcpUrl(run.id),
        mcpServers: this.#mcpServers(project, run.role),
        model: run.model ?? this.#model(project, run.role, run.agent),
        effort: this.#runEffort(project, run) || undefined,
        git,
        locale,
        resumeSessionId: resume ? run.sessionId : undefined,
        signal: controller.signal,
        emit: (kind, text, tool) => this.#emit(run.id, kind, text, tool),
        setSessionId: (sessionId) => this.#update(run.id, { sessionId }),
        setCost: (costUsd) => {
          this.#update(run.id, { costUsd })
          this.#publishRun(run.id)
        },
        addUsage: (usage) => {
          this.#addUsage(run.id, usage)
          this.#publishRun(run.id)
        },
        ask: (input) => this.ask(run.id, input, controller.signal),
        deferredAnswers: () => this.#deferredAnswers(run.id),
      }
      const result = await runner.run(ctx)
      if (this.#closing) return
      await this.#publishApk(this.get(run.id))
      this.#update(run.id, { report: result.report ?? result.summary })
      await this.#finish(run.id, 'succeeded', result.summary, result.costUsd)
      await this.#afterSuccess(this.get(run.id))
    } catch (error) {
      if (this.#closing) return
      if (controller.signal.aborted) {
        await this.#finish(run.id, 'cancelled', this.#texts(run.projectId).cancelled)
      } else {
        this.log.error({ err: error, run: run.id }, 'run failed')
        this.#emit(run.id, 'error', (error as Error).message)
        await this.#finish(run.id, 'failed', (error as Error).message)
      }
    } finally {
      this.#controllers.delete(run.id)
      this.#deferred.delete(run.id)
      this.#rejectPending(run.id, new Error('Run finished'))
      if (!this.#closing) {
        void this.projects.publish(run.projectId)
        this.schedule()
      }
    }
  }

  /**
   * Working folder of the run: the ticket's worktree, whose branch is recorded in the ticket, or
   * the one its automation takes (then without `ticket`). `resumed`: it stays as the agent left it.
   */
  async #prepare(run: AgentRun, resumed = false) {
    const project = this.projects.get(run.projectId)
    let ticket: Ticket | undefined
    let dir: string
    if (run.automation) {
      const { pr, output } = run.automation
      const branch = output === 'newPr' ? runBranch(run) : undefined
      dir = pr
        ? (await this.workspaces.ensurePrWorktree(project, pr, resumed)).dir
        : (await this.workspaces.ensureRunWorktree(project, run.id, branch)).dir
    } else {
      ticket = await this.tickets.get(run.projectId, run.ticketId)
      const worktree = await this.workspaces.ensureWorktree(project, ticket)
      dir = worktree.dir
      if (ticket.branch !== worktree.branch) {
        ticket = await this.tickets.update(project.id, ticket.id, { branch: worktree.branch })
      }
      // The pull request existed before the ticket: others may push to its branch.
      if (ticket.source?.kind === 'pr' && !resumed) {
        await this.workspaces
          .fastForward(project.id, dir, worktree.branch)
          .catch((error: unknown) => this.log.warn({ err: error, run: run.id }, 'branch not read'))
      }
    }
    this.#update(run.id, {
      workdir: dir,
      ...(!resumed && { startSha: await this.workspaces.head(dir) }),
    })
    return { project, ticket, workdir: dir }
  }

  /** Profile of the run, with the access its automation leaves it. */
  #runProfile(run: AgentRun): AgentProfile {
    const profile = this.profile(run.projectId, run.role)
    return { ...profile, access: runAccess(profile.access, run) }
  }

  /** The agent worked: its commits are told from the others', whoever signs them. */
  async #recordCommits(row: RunRow) {
    if (!row.workdir || !row.startSha) return
    try {
      const project = this.projects.get(row.projectId)
      const base = row.automation?.pr?.base ?? project.defaultBranch
      const commits = await this.workspaces.commitsSince(row.workdir, row.startSha, base)
      if (!commits.length) return
      this.db
        .insert(agentCommits)
        .values(commits.map((commit) => ({ projectId: row.projectId, ...commit })))
        .onConflictDoNothing()
        .run()
    } catch (error) {
      this.log.warn({ err: error, run: row.id }, "agent's commits not recorded")
    }
  }

  /**
   * Before an agent that runs code: the tools the project enables. mise and the Android SDK
   * get installed if missing, then mise installs the repository's tool versions. A failure
   * does not stop the agent: it learns about it in its first message. Returns the end of the
   * output of the failures.
   */
  async #setup(
    run: AgentRun,
    profile: AgentProfile,
    project: Project,
    workdir: string,
    signal?: AbortSignal,
  ): Promise<string | undefined> {
    if (profile.access === 'read') return undefined
    const texts = this.#texts(project.id)
    const failures: string[] = []
    const step = async (label: string, job: () => Promise<void>) => {
      try {
        await job()
      } catch (error) {
        if (signal?.aborted) throw error
        const output = tail((error as Error).message)
        this.#emit(run.id, 'error', texts.stepFailed(label, output))
        failures.push(texts.stepFailure(label, output))
      }
    }
    if (project.android) {
      await step(DEV_TOOLS['android-sdk'].name, () => this.#require(run.id, texts, 'android-sdk'))
    }
    if (project.mise) {
      const label = texts.miseInstall
      await step(label, async () => {
        await this.#require(run.id, texts, 'mise')
        this.#emit(run.id, 'status', label)
        const packageManager = await this.devTools.packageManager(workdir)
        await this.devTools.installVersions(workdir, signal, packageManager)
      })
    }
    return failures.join('\n\n') || undefined
  }

  /** Installs the tool if still missing, saying so in the thread of the run. */
  async #require(runId: string, texts: ThreadTexts, id: DevToolId) {
    if (this.devTools.ready(id)) return
    const { name } = DEV_TOOLS[id]
    this.#emit(runId, 'status', texts.installing(name))
    if (!(await this.devTools.ensure(id))) {
      throw new Error(texts.installFailed(name, this.devTools.get(id).error ?? ''))
    }
  }

  /**
   * Swaps the skills installed in the worktree (previous role) for those the project enables for
   * this role, in the folder of the run's harness. A failure does not stop the agent.
   */
  async #installSkills(run: AgentRun, project: Project, workdir: string) {
    const texts = this.#texts(project.id)
    try {
      const owner = this.projects.ownerOf(project.id) ?? DEFAULT_USER_ID
      const { installed, shadowed } = await this.skills
        .of(owner)
        .installFor(workdir, project.skills, run.role, run.agent)
      for (const skill of shadowed) {
        this.#emit(run.id, 'status', texts.skillShadowed(skill.name, skill.path))
      }
      if (installed.length) {
        this.#emit(run.id, 'status', texts.skillsInstalled(installed.join(', ')))
      }
    } catch (error) {
      this.log.error({ err: error, run: run.id }, 'skills not installed')
      this.#emit(run.id, 'error', texts.skillsFailed((error as Error).message))
    }
  }

  /**
   * Environment of the project's agents, with the tools it enables, and the version of the
   * package manager mise takes from the package.json of the working folder.
   */
  async #agentEnv(
    project: Project,
    git: GitSettings,
    workdir: string,
  ): Promise<Record<string, string>> {
    return {
      ...agentEnv({
        mise: project.mise,
        android: project.android ? this.devTools.androidSdk() : undefined,
        git,
        packageManager: project.mise ? await this.devTools.packageManager(workdir) : undefined,
      }),
      // The owner's HOME (harness and gh/glab logins) and git credentials.
      ...this.accounts.env(this.projects.ownerOf(project.id) ?? DEFAULT_USER_ID),
    }
  }

  /**
   * End of an agent that pushes code on an Android project with the SDK: the APK it built during the
   * run is made available through a QR code on the ticket's page.
   */
  async #publishApk(run: AgentRun) {
    if (run.automation) return
    const project = this.projects.get(run.projectId)
    if (!project.android || !run.workdir || !run.startedAt) return
    if (!findProfile(this.#settings(run.projectId).agentProfiles, run.role)?.git) return
    const texts = this.#texts(run.projectId)
    try {
      const ticket = await this.tickets.get(run.projectId, run.ticketId)
      const apk = await this.devApks.publish(
        project.id,
        ticket,
        run.workdir,
        new Date(run.startedAt),
      )
      this.#emit(run.id, 'status', apk ? texts.apkReady(apk.fileName) : texts.noApk)
    } catch (error) {
      this.log.error({ err: error, run: run.id }, 'dev agent APK not published')
      this.#emit(run.id, 'error', texts.apkFailed((error as Error).message))
    }
  }

  /**
   * Once the column's agent succeeds, the ticket moves to the column's `onSuccess` (which may
   * start that column's agent).
   */
  async #afterSuccess(run: AgentRun) {
    // The automation reads the end of its run: the board does not move.
    if (run.automation) return
    const ticket = await this.tickets.get(run.projectId, run.ticketId)
    const column = findColumn(this.projects.get(run.projectId).workflow, ticket.status)
    if (column?.agent !== run.role || !column.onSuccess) return
    await this.tickets.update(run.projectId, ticket.id, { status: column.onSuccess })
  }

  // ── Sync mode (tmux) ─────────────────────────────────────────────────────

  async #startSync(run: AgentRun) {
    try {
      const { project, ticket, workdir } = await this.#prepare(run)
      // The automations only launch async runs.
      if (!ticket) throw new Error('No interactive mode without a ticket')
      const profile = this.profile(run.projectId, run.role)
      const name = TmuxSessions.sessionName(project.id, ticket.id)
      await this.tmux.kill(name)
      await this.#installSkills(run, project, workdir)
      const setupError = await this.#setup(run, profile, project, workdir)
      const locale = this.#locale(project.id)
      const texts = threadTexts(locale)
      const prompt = initialPrompt(
        profile,
        project,
        ticket,
        locale,
        this.#row(run.id).instructions ?? undefined,
        setupError,
      )
      const installed = this.harnesses.installed(run.agent)
      if (!installed) throw new Error(texts.harnessNotInstalled(AGENT_LABELS[run.agent]))
      const { definition, dir } = installed
      const git = this.#git(project)
      const external = this.#mcpServers(project, run.role).filter((server) => {
        const supported = definition.syncTransports.includes(server.transport)
        if (!supported) {
          this.#emit(
            run.id,
            'status',
            texts.mcpServerSkipped(server.name, server.transport, AGENT_LABELS[run.agent]),
          )
        }
        return supported
      })
      // The session's secrets (MCP headers and variables) go there, not on the command line.
      const sessionDir = await TmuxSessions.privateDir()
      const launch = definition.sync(definition.cli(dir), {
        dir: sessionDir,
        access: profile.access,
        mcpServers: [platformMcpServer(this.#mcpUrl(run.id)), ...external],
        systemPrompt: systemPrompt(
          profile,
          run,
          git,
          locale,
          this.#rolePrompt(project, profile, locale),
        ),
        prompt,
        model: (run.model ?? this.#model(project, run.role, run.agent)) || undefined,
        effort: this.#runEffort(project, run) || undefined,
      })
      await this.tmux.start({
        name,
        cwd: workdir,
        command: [launch.command, ...launch.args],
        env: {
          ...(await this.#agentEnv(project, git, workdir)),
          ...launch.env,
          TERM: 'xterm-256color',
        },
        dir: sessionDir,
        files: launch.files,
      })
      this.#update(run.id, { tmuxSession: name })
      this.#emit(run.id, 'status', texts.tmuxOpened(name, workdir))
      this.#publishRun(run.id)
      this.#monitorSync(this.get(run.id))
    } catch (error) {
      if (this.#closing) return
      this.#emit(run.id, 'error', (error as Error).message)
      await this.#finish(run.id, 'failed', (error as Error).message)
    }
  }

  /**
   * The sync session ends when the agent's CLI quits: like a successful async agent, the ticket
   * then moves to its column's `onSuccess`.
   */
  #monitorSync(run: AgentRun) {
    const name = run.tmuxSession
    if (!name || this.#syncMonitors.has(run.id)) return
    const check = async () => {
      if (await this.tmux.has(name)) return
      clearInterval(timer)
      this.#syncMonitors.delete(run.id)
      // The CLI quit: what it left running in the background goes with it.
      await this.tmux.kill(name)
      // The run may be gone with its project.
      const current = this.projectOfRun(run.id) && this.get(run.id)
      if (!current || !ACTIVE_RUN_STATUSES.includes(current.status)) return
      const { sessionEnded } = this.#texts(run.projectId)
      this.#rejectPending(run.id, new Error(sessionEnded))
      await this.#publishApk(current)
      await this.#finish(run.id, 'succeeded', sessionEnded)
      await this.#afterSuccess(this.get(run.id))
      await this.projects.publish(run.projectId)
    }
    const timer = setInterval(() => {
      check().catch((error: unknown) =>
        this.log.error({ err: error, run: run.id }, 'sync session check failed'),
      )
    }, SYNC_POLL_MS)
    timer.unref()
    this.#syncMonitors.set(run.id, timer)
  }

  async terminalLog(id: string): Promise<string> {
    const run = this.get(id)
    if (!run.tmuxSession || !(await this.tmux.has(run.tmuxSession))) return ''
    return (await this.tmux.capture(run.tmuxSession)).replace(/\s+$/, '')
  }

  async sendInput(id: string, text: string) {
    const run = this.get(id)
    if (run.mode !== 'sync' || !run.tmuxSession || run.status === 'succeeded') {
      throw conflict('noInteractiveSession')
    }
    await this.tmux.send(run.tmuxSession, text)
    this.#emit(id, 'user', text)
  }

  // ── Questions ────────────────────────────────────────────────────────────

  /** Records the question, pauses the run and waits for the answer. */
  ask(runId: string, input: AskInput, signal?: AbortSignal): Promise<string> {
    if (signal?.aborted) return Promise.reject(new Error('Question abandoned'))
    const run = this.get(runId)
    const id = shortId()
    this.db
      .insert(questions)
      .values({
        id,
        runId,
        question: input.question,
        header: input.header,
        options: input.options,
        multiSelect: input.multiSelect,
      })
      .run()
    this.#update(runId, { status: 'waiting_input' })
    this.#publishRun(runId)
    const question = this.#question(id)
    this.events.publish({ type: 'agent.question', question })
    void this.projects.publish(run.projectId)

    return new Promise<string>((resolve, reject) => {
      this.#pendingAnswers.set(id, { runId, resolve, reject })
      signal?.addEventListener(
        'abort',
        () => {
          this.#pendingAnswers.delete(id)
          reject(new Error('Question abandoned'))
        },
        { once: true },
      )
    })
  }

  answer(questionId: string, input: AnswerQuestionBody): AgentQuestion {
    const body = AnswerQuestionBody.parse(input)
    const row = this.db.select().from(questions).where(eq(questions.id, questionId)).get()
    if (!row) throw notFound('questionNotFound')
    if (row.answer !== null) throw conflict('questionAlreadyAnswered')
    const choice = Array.isArray(body.answer) ? body.answer.join(', ') : body.answer
    const answer = body.details?.trim()
      ? this.#texts(this.get(row.runId).projectId).answerDetails(choice, body.details.trim())
      : choice

    this.db
      .update(questions)
      .set({ answer, answeredAt: now() })
      .where(eq(questions.id, questionId))
      .run()
    const question = this.#question(questionId)
    this.events.publish({ type: 'question.answered', question })
    this.#emit(row.runId, 'user', answer)

    const run = this.get(row.runId)
    const pending = this.#pendingAnswers.get(questionId)
    if (pending) {
      this.#pendingAnswers.delete(questionId)
      if (run.status === 'waiting_input' && !this.#hasPendingQuestion(run.id)) {
        this.#update(run.id, { status: 'running' })
        this.#publishRun(run.id)
      }
      pending.resolve(answer)
    } else if (run.status === 'waiting_input' && run.mode === 'async' && run.sessionId) {
      // The agent's process no longer exists (restart): resume its session.
      this.#resumePrompts.set(
        run.id,
        resumePrompt(row.question, answer, this.#locale(run.projectId)),
      )
      this.#update(run.id, { status: 'queued' })
      this.#publishRun(run.id)
      this.schedule()
    }
    void this.projects.publish(run.projectId)
    return question
  }

  #hasPendingQuestion(runId: string) {
    return [...this.#pendingAnswers.values()].some((p) => p.runId === runId)
  }

  #rejectPending(runId: string, error: Error) {
    for (const [id, pending] of this.#pendingAnswers) {
      if (pending.runId !== runId) continue
      this.#pendingAnswers.delete(id)
      pending.reject(error)
    }
  }

  // ── Platform MCP tools ───────────────────────────────────────────────────

  /** The run's own ticket, for the tools that take none. */
  #ticketOf(run: AgentRun): TicketId {
    if (run.subject.kind !== 'ticket') throw conflict('runHasNoTicket')
    return run.subject.ticketId
  }

  async mcpGetTicket(runId: string, otherId?: number): Promise<string> {
    const run = this.get(runId)
    const ticket = await this.tickets.get(run.projectId, otherId ?? this.#ticketOf(run))
    return ticketText(this.tickets, this.forge, run.projectId, ticket)
  }

  mcpGetAttachment(runId: string, name: string, otherId?: number): Promise<AttachmentContent> {
    const run = this.get(runId)
    return attachmentContent(this.tickets, run.projectId, otherId ?? this.#ticketOf(run), name)
  }

  async mcpUpdateTicket(runId: string, input: { body?: string; title?: string }): Promise<string> {
    const run = this.get(runId)
    if (input.body === undefined && input.title === undefined) return 'Nothing to update.'
    const ticketId = this.#ticketOf(run)
    await this.tickets.update(run.projectId, ticketId, input)
    return `Ticket #${ticketId} updated.`
  }

  /** The pull request an automation launched the run on, read from the forge. */
  async mcpGetPullRequest(runId: string): Promise<string> {
    const { projectId, automation } = this.get(runId)
    if (!automation?.pr) throw conflict('runHasNoPullRequest')
    return this.forge.pullRequestText(projectId, automation.pr.number)
  }

  async mcpListTickets(runId: string): Promise<string> {
    const { projectId } = this.get(runId)
    const { workflow } = this.projects.get(projectId)
    const locale = this.#locale(projectId)
    return ticketListText(workflow, await this.tickets.list(projectId), locale)
  }

  /**
   * A ticket the agent of an automation finds useful, in the column of the automation: checked
   * again here, the board may have changed since it was launched.
   */
  mcpCreateTicket(runId: string, input: { title: string; body: string }): Promise<string> {
    return this.#creations.run(runId, async () => {
      const { projectId, automation } = this.get(runId)
      if (!automation?.tickets) throw conflict('automationTicketMode')
      const { column, max } = automation.tickets
      if (automation.created.length >= max) throw conflict('automationTicketLimit', { max })
      const { workflow } = this.projects.get(projectId)
      const problem = ticketColumnProblem(workflow, column, 'agent', !automation.readOnly)
      if (problem) throw httpError(409, problem)
      const source = automation.pr ?? automation.issue
      const ticket = await this.tickets.create(
        projectId,
        { ...input, status: column },
        source && {
          source: {
            kind: automation.pr ? 'pr' : 'issue',
            number: source.number,
            url: source.url,
          },
        },
      )
      this.#update(runId, {
        automation: { ...automation, created: [...automation.created, ticket.id] },
      })
      this.#publishRun(runId)
      return `Ticket #${ticket.id} created.`
    })
  }

  /**
   * The question is deferred: the tool returns right away and the answer goes out on the
   * agent's next turn, so no MCP call timeout of the harness limits the wait. The sync
   * mode does not expose this tool: the user answers in the CLI.
   */
  mcpAskUser(
    runId: string,
    input: {
      question: string
      options: { label: string; description?: string }[]
      multiSelect: boolean
    },
  ): string {
    const controller = this.#controllers.get(runId)
    if (!controller) throw conflict('noAsyncAgent')
    const answer = this.ask(runId, input, controller.signal)
    answer.catch(() => undefined)
    const list = this.#deferred.get(runId) ?? []
    list.push({ question: input.question, answer })
    this.#deferred.set(runId, list)
    return (
      'Question sent to the user. End your turn now, without doing anything else: ' +
      'their answer will come in the next message.'
    )
  }

  async #deferredAnswers(runId: string) {
    const list = this.#deferred.get(runId) ?? []
    this.#deferred.delete(runId)
    return Promise.all(list.map(async (d) => ({ question: d.question, answer: await d.answer })))
  }

  async mcpSetPullRequest(runId: string, url: string): Promise<string> {
    const run = this.get(runId)
    if (run.automation) {
      this.#update(runId, { automation: { ...run.automation, prUrl: url } })
      this.#publishRun(runId)
      this.#emit(runId, 'status', this.#texts(run.projectId).prRecorded(prLabel(url)))
      return 'Pull request recorded.'
    }
    await this.tickets.update(run.projectId, run.ticketId, { prUrl: url })
    this.events.publish({
      type: 'pr.created',
      projectId: run.projectId,
      ticketId: run.ticketId,
      url,
    })
    this.#emit(runId, 'status', this.#texts(run.projectId).prRecorded(prLabel(url)))
    return 'Pull request recorded on the ticket.'
  }

  async mcpSubmitReview(
    runId: string,
    input: { summary: string; remarks: ReviewRemark[] },
  ): Promise<string> {
    const values = { runId, summary: input.summary, remarks: input.remarks }
    this.db
      .insert(reviews)
      .values(values)
      .onConflictDoUpdate({ target: reviews.runId, set: values })
      .run()
    const row = this.db.select().from(reviews).where(eq(reviews.runId, runId)).get()!
    this.events.publish({ type: 'review.done', review: toReview(row, this.#row(runId)) })
    return `Review recorded (${input.remarks.length} remark(s)).`
  }

  // ── Internal ─────────────────────────────────────────────────────────────

  /**
   * Model the project picks for the profile, if it does target this agent; else the profile's,
   * for its harness; otherwise the application's one for the harness. Empty: the harness's
   * default.
   */
  #model(project: Project, role: AgentRole, agent: AgentKind): string {
    const forProject = project.defaultAgents[role] === agent ? project.models[role] : ''
    if (forProject) return forProject
    const settings = this.#settings(project.id)
    const profile = findProfile(settings.agentProfiles, role)
    if (profile?.model && (profile.harness ?? agent) === agent) return profile.model
    return settings.harnessModels[agent] ?? ''
  }

  /** Same rule as the model, for the reasoning effort; a level the harness lacks is skipped. */
  #effort(project: Project, role: AgentRole, agent: AgentKind): Effort {
    const settings = this.#settings(project.id)
    const profile = findProfile(settings.agentProfiles, role)
    return (
      effortFor(agent, project.defaultAgents[role] === agent ? project.efforts[role] : '') ||
      effortFor(agent, (profile?.harness ?? agent) === agent ? profile?.effort : '') ||
      effortFor(agent, settings.harnessEfforts[agent])
    )
  }

  /** Effort recorded at launch; older runs have none recorded: the current settings. */
  #runEffort(project: Project, run: AgentRun): Effort {
    return run.effort === undefined
      ? this.#effort(project, run.role, run.agent)
      : effortFor(run.agent, run.effort as Effort)
  }

  /**
   * Settings of the project's owner: their profiles, models, MCP servers, git identity and
   * language drive the project's agents.
   */
  #settings(projectId: string): Settings {
    return this.settings.forUser(this.projects.ownerOf(projectId) ?? DEFAULT_USER_ID)
  }

  /**
   * Agent profile of the library of the project's owner; a 400 error when it is unknown
   * (deleted since).
   */
  profile(projectId: string, role: AgentRole): AgentProfile {
    const profile = findProfile(this.#settings(projectId).agentProfiles, role)
    if (!profile) throw badRequest('agentProfileUnknown', { role })
    return profile
  }

  /** Git identity and conventions of the project, completed by the application's ones. */
  #git(project: Project): GitSettings {
    return resolveGitSettings(this.#settings(project.id).git, project.git)
  }

  /** Role block of the system prompt: the project's, else the profile's, else the default. */
  #rolePrompt(project: Project, profile: AgentProfile, locale: Locale): string {
    return resolveRolePrompt(profile, project.agentPrompts, locale)
  }

  /** Language of the agents, read when a run starts: a running run keeps its own. */
  #locale(projectId: string): Locale {
    return this.#settings(projectId).language
  }

  /** What the platform writes in the project's runs, in the agents' language. */
  #texts(projectId: string): ThreadTexts {
    return threadTexts(this.#locale(projectId))
  }

  /** External MCP servers of the catalog the project enables for the profile. */
  #mcpServers(project: Project, role: AgentRole): McpServerConfig[] {
    return enabledMcpServers(this.#settings(project.id).mcpServers, project.mcpServers, role)
  }

  #mcpUrl(runId: string) {
    return `${this.config.internalUrl}/mcp/${this.#row(runId).mcpToken}`
  }

  #row(id: string): RunRow {
    const row = this.db.select().from(agentRuns).where(eq(agentRuns.id, id)).get()
    if (!row) throw notFound('runNotFound')
    return row
  }

  #update(id: string, patch: Partial<RunRow>) {
    this.db.update(agentRuns).set(patch).where(eq(agentRuns.id, id)).run()
  }

  /** Adds in SQL: the totals span the turns, the resumes and the restarts of the run. */
  #addUsage(id: string, usage: TokenUsage) {
    const add = (column: SQLiteColumn, n: number | undefined) =>
      n === undefined ? undefined : sql`coalesce(${column}, 0) + ${n}`
    this.db
      .update(agentRuns)
      .set({
        inputTokens: add(agentRuns.inputTokens, usage.input),
        outputTokens: add(agentRuns.outputTokens, usage.output),
        cacheReadTokens: add(agentRuns.cacheReadTokens, usage.cacheRead),
        cacheWriteTokens: add(agentRuns.cacheWriteTokens, usage.cacheWrite),
        thoughtTokens: add(agentRuns.thoughtTokens, usage.thought),
      })
      .where(eq(agentRuns.id, id))
      .run()
  }

  #publishRun(id: string): AgentRun {
    const run = this.get(id)
    this.events.publish({ type: 'run.updated', run })
    return run
  }

  async #finish(id: string, status: AgentRunStatus, result: string, costUsd?: number) {
    // Before its end is known: the automations waiting for it look at the commits.
    await this.#recordCommits(this.#row(id))
    this.#update(id, {
      status,
      result,
      finishedAt: now(),
      ...(costUsd !== undefined && { costUsd }),
    })
    this.#publishRun(id)
  }

  #emit(runId: string, kind: RunEventKind, text: string, tool?: string) {
    const row = this.db.insert(runEvents).values({ runId, kind, text, tool }).returning().get()
    this.events.publish({ type: 'run.event', event: { ...row, tool: row.tool ?? undefined } })
  }

  #count(projectId: string, statuses: readonly AgentRunStatus[]) {
    return this.db
      .select({ n: sql<number>`count(*)` })
      .from(agentRuns)
      .where(and(eq(agentRuns.projectId, projectId), inArray(agentRuns.status, statuses)))
      .get()!.n
  }

  #question(id: string): AgentQuestion {
    return this.#questions(eq(questions.id, id))[0]!
  }

  #questions(where: SQL | undefined): AgentQuestion[] {
    return this.db
      .select({ question: questions, run: agentRuns })
      .from(questions)
      .innerJoin(agentRuns, eq(questions.runId, agentRuns.id))
      .where(where)
      .orderBy(asc(questions.createdAt))
      .all()
      .map(({ question, run }) => toQuestion(question, run))
  }
}

const now = () => new Date().toISOString()

function toRun(row: RunRow): AgentRun {
  return {
    id: row.id,
    projectId: row.projectId,
    subject: runSubject(row),
    ticketId: row.ticketId,
    ticketTitle: row.ticketTitle,
    automation: row.automation ? RunAutomation.parse(row.automation) : undefined,
    startSha: row.startSha ?? undefined,
    agent: row.agent,
    mode: row.mode,
    role: row.role,
    status: row.status,
    model: row.model ?? undefined,
    effort: row.effort ?? undefined,
    result: row.result ?? undefined,
    sessionId: row.sessionId ?? undefined,
    tmuxSession: row.tmuxSession ?? undefined,
    workdir: row.workdir ?? undefined,
    costUsd: row.costUsd ?? undefined,
    tokens: toTokens(row),
    createdAt: row.createdAt,
    startedAt: row.startedAt ?? undefined,
    finishedAt: row.finishedAt ?? undefined,
  }
}

function toTokens(row: RunRow): TokenUsage | undefined {
  if (row.inputTokens === null && row.outputTokens === null) return undefined
  return {
    input: row.inputTokens ?? 0,
    output: row.outputTokens ?? 0,
    cacheRead: row.cacheReadTokens ?? undefined,
    cacheWrite: row.cacheWriteTokens ?? undefined,
    thought: row.thoughtTokens ?? undefined,
  }
}

function toQuestion(row: QuestionRow, run: RunRow): AgentQuestion {
  return {
    id: row.id,
    runId: row.runId,
    projectId: run.projectId,
    subject: runSubject(run),
    ticketId: run.ticketId,
    ticketTitle: run.ticketTitle,
    agent: run.agent,
    role: run.role,
    question: row.question,
    header: row.header ?? undefined,
    options: row.options,
    multiSelect: row.multiSelect,
    createdAt: row.createdAt,
    answer: row.answer ?? undefined,
    answeredAt: row.answeredAt ?? undefined,
  }
}

function toReview(row: typeof reviews.$inferSelect, run: RunRow): Review {
  return {
    runId: row.runId,
    projectId: run.projectId,
    subject: runSubject(run),
    ticketId: run.ticketId,
    agent: run.agent,
    summary: row.summary,
    remarks: row.remarks,
    createdAt: row.createdAt,
  }
}

/** `#12`, or the address of a pull request whose number is not known. */
const prLabel = (url: string) => (prNumber(url) ? `#${prNumber(url)}` : url)

/** End of the output of a failed command: its last lines explain the error. */
function tail(output: string, lines = 30): string {
  return output.trim().split('\n').slice(-lines).join('\n').slice(-4000)
}
