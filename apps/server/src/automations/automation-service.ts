import {
  ACTIVE_RUN_STATUSES,
  automationProblem,
  automationProfile,
  AutomationInput,
  AutomationSettings,
  DEFAULT_USER_ID,
  findProfile,
  isExecutionOver,
  nextDates,
  OVERVIEW_JOURNAL_LINES,
  triggerProblem,
  triggerSpec,
  trustProblem,
  withBuiltinProfiles,
  type AgentProfile,
  type Automation,
  type AutomationExecution,
  type AutomationExecutionDetail,
  type AutomationNotify,
  type AutomationPreview,
  type AutomationPreviewBody,
  type AutomationStatus,
  type AutomationTrigger,
  type ErrorInfo,
  type JobStatus,
  type JournalEntry,
  type JournalOutcome,
  type ProjectAutomations,
  type ServerEvent,
  type Ticket,
} from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import type { Db } from '../db/client.js'
import type { EventBus } from '../events/event-bus.js'
import { forgeError, type ForgeService } from '../forges/forge-service.js'
import { conflict, errorInfo, httpError } from '../lib/http-error.js'
import { KeyedQueue } from '../lib/keyed-queue.js'
import type { ProjectService } from '../projects/project-service.js'
import type { Workspaces } from '../projects/workspaces.js'
import type { RunService } from '../runs/run-service.js'
import type { SettingsService } from '../settings/settings-service.js'
import type { TicketService } from '../tickets/ticket-service.js'
import {
  AutomationStore,
  executionDetail,
  executionView,
  type Execution,
  type JournalRow,
  type StoredAutomation,
} from './automation-store.js'
import type { AutomationEvent } from './event.js'
import { AutomationExecutor, type ProjectState } from './executor.js'
import { ForgeSnapshot } from './forge-snapshot.js'
import { linkedTicket } from './linked-ticket.js'
import { triggerReader } from './triggers/index.js'
import type { Occurrence, ReadContext } from './triggers/types.js'

/** The schedules are looked at this often; the forges at their own pace. */
const TICK_MS = 15_000
/** The clocks of the server and of the forge may differ: what is read overlaps. */
const OVERLAP_MS = 10 * 60_000
const DAY_MS = 24 * 3_600_000
/** Worktrees left by a run that failed or was stopped, to look into. */
const WORKTREE_DAYS = 3
const PREVIEW_ITEMS = 50
/** The login of the project's account is read again after this. */
const LOGIN_MS = 10 * 60_000

/** What one pass over a project reads once. */
interface Pass {
  state: ProjectState
  settings: AutomationSettings
  forge(): Promise<ForgeSnapshot>
  tickets: readonly Ticket[]
  now: Date
}

/** State of a project's forge account, as the last calls showed it. */
interface ForgeHealth {
  login?: { name: string; at: number }
  readError?: ErrorInfo
  writeError?: ErrorInfo
  lastAt?: string
}

/**
 * The automations of the projects: "when this happens, do that, with or without a ticket". Reads
 * the triggers regularly, keeps the events each automation must handle, within its limits and the
 * security rules, and hands them to the executor. Everything about a project runs one at a time.
 */
export class AutomationService {
  readonly #store: AutomationStore
  readonly #executor: AutomationExecutor
  readonly #queue = new KeyedQueue()
  readonly #health = new Map<string, ForgeHealth>()
  /** Why the source of an automation that does not read the forge (a feed) could not be read. */
  readonly #readErrors = new Map<string, ErrorInfo>()
  /** Last read of each automation's trigger. */
  readonly #readAt = new Map<string, number>()
  /** Last look at the merges that wait, by project. */
  readonly #mergesAt = new Map<string, number>()
  readonly #passes = new Set<Promise<unknown>>()
  readonly #unsubscribe: () => void
  #timer?: NodeJS.Timeout
  #ticking = false
  #closing = false
  #upSince = new Date()
  #lastPass?: { at: number; error?: string }
  #sweptAt = 0

  constructor(
    db: Db,
    private readonly events: EventBus,
    private readonly projects: ProjectService,
    private readonly tickets: TicketService,
    private readonly runs: RunService,
    private readonly forge: ForgeService,
    private readonly workspaces: Workspaces,
    private readonly settings: SettingsService,
    private readonly log: FastifyBaseLogger,
    /** Nothing happens for the projects of a disabled user. */
    private readonly users: { isDisabled(userId: string): boolean },
  ) {
    this.#store = new AutomationStore(db)
    this.#executor = new AutomationExecutor(
      this.#store,
      events,
      tickets,
      runs,
      forge,
      workspaces,
      (projectId) => this.#state(projectId),
      (projectId, error) => this.#setHealth(projectId, { writeError: error }),
      log,
    )
    this.#unsubscribe = events.subscribe((event) => {
      if (event.type === 'run.updated' && event.run.automation) {
        const { id, projectId } = event.run
        this.#background(projectId, () => this.#follow(id))
      }
      if (event.type === 'project.deleted') this.#health.delete(event.projectId)
    })
    // A profile an automation launches cannot leave the library.
    settings.guard((patch, userId) => {
      if (patch.agentProfiles) this.#assertProfilesKept(patch.agentProfiles, userId)
    })
  }

  // ── Life cycle ───────────────────────────────────────────────────────────

  start() {
    this.#upSince = new Date()
    for (const execution of this.#store.open()) {
      this.#background(execution.projectId, () => this.#reconcile(execution))
    }
    this.#timer = setInterval(() => this.#tick(), TICK_MS)
    this.#timer.unref()
    this.#tick()
  }

  async stop() {
    this.#closing = true
    this.#unsubscribe()
    clearInterval(this.#timer)
    await Promise.allSettled(this.#passes)
  }

  pollStatus(): JobStatus {
    return {
      lastAt: this.#lastPass && new Date(this.#lastPass.at).toISOString(),
      nextAt: this.#timer && new Date((this.#lastPass?.at ?? Date.now()) + TICK_MS).toISOString(),
      error: this.#lastPass?.error,
    }
  }

  /** Runs a job of the project after those before it; its failure is only logged. */
  #background(projectId: string, job: () => Promise<void>) {
    if (this.#closing) return
    const pass = this.#queue
      .run(projectId, async () => {
        if (!this.#closing && this.projects.ownerOf(projectId) !== undefined) await job()
      })
      .catch((error: unknown) => this.log.error({ err: error, project: projectId }, 'automation'))
      .finally(() => this.#passes.delete(pass))
    this.#passes.add(pass)
  }

  #tick() {
    if (this.#ticking || this.#closing) return
    this.#ticking = true
    const pass = this.#pollAll()
      .then((error) => (this.#lastPass = { at: Date.now(), error }))
      .catch((error: unknown) => {
        this.#lastPass = { at: Date.now(), error: (error as Error).message }
        this.log.error({ err: error }, 'automations pass failed')
      })
      .finally(() => {
        this.#ticking = false
        this.#passes.delete(pass)
      })
    this.#passes.add(pass)
  }

  /** Reads what is due in every project; returns the first failure. */
  async #pollAll(): Promise<string | undefined> {
    const withAutomations = new Set([
      ...this.#store.list().map((a) => a.projectId),
      ...this.#store.open().map((e) => e.projectId),
    ])
    await Promise.all(
      [...withAutomations].map((id) => this.#queue.run(id, () => this.#pollProject(id))),
    )
    if (Date.now() - this.#sweptAt > DAY_MS / 4) await this.#sweep()
    return [...this.#health]
      .filter(([, health]) => health.readError)
      .map(([id, health]) => `${id}: ${health.readError!.code}`)[0]
  }

  /** Reads the project's triggers now, whatever their pace. */
  async poll(projectId: string): Promise<void> {
    this.projects.get(projectId)
    await this.#queue.run(projectId, () => this.#pollProject(projectId, true))
  }

  /** The run may have ended while nobody listened. */
  async #reconcile({ id }: Execution) {
    const execution = this.#store.execution(id)
    if (isExecutionOver(execution.state) || !execution.runId) return
    const known = this.runs.projectOfRun(execution.runId) !== undefined
    if (known) await this.#follow(execution.runId)
    else {
      this.#executor.update(id, { state: 'failed', reason: { code: 'automationInterrupted' } })
    }
  }

  async #follow(runId: string) {
    if (this.runs.projectOfRun(runId) === undefined) return
    const run = this.runs.get(runId)
    await this.#executor.follow(run)
    // Its target is free: what waited for it goes on.
    if (!ACTIVE_RUN_STATUSES.includes(run.status)) await this.#executor.advanceAll(run.projectId)
  }

  /** Removes the comments' old keys, and the worktrees nobody needs anymore. */
  async #sweep() {
    this.#sweptAt = Date.now()
    this.#store.forgetSeen(new Date(Date.now() - 2 * DAY_MS).toISOString())
    const used = new Set(this.runs.list({ status: ACTIVE_RUN_STATUSES }).map((r) => r.workdir))
    for (const project of this.projects.list()) {
      for (const { dir, changedAt } of await this.workspaces.automationWorktrees(project.id)) {
        if (used.has(dir) || Date.now() - changedAt < WORKTREE_DAYS * DAY_MS) continue
        await this.workspaces
          .removeWorktree(project.id, dir, { force: true, deleteBranch: true })
          .catch((error: unknown) => this.log.warn({ err: error, dir }, 'worktree not removed'))
      }
    }
  }

  // ── Project ──────────────────────────────────────────────────────────────

  #owner(projectId: string): string {
    return this.projects.ownerOf(projectId) ?? DEFAULT_USER_ID
  }

  #state(projectId: string): ProjectState {
    const project = this.projects.get(projectId)
    const settings = this.settings.forUser(this.#owner(projectId))
    return {
      project,
      settings,
      workflow: project.workflow,
      profiles: settings.agentProfiles,
      forge: this.forge.supported(projectId),
      enabled: this.#store.settings(projectId).enabled,
    }
  }

  getSettings(projectId: string): AutomationSettings {
    return this.#store.settings(projectId)
  }

  /** Switching the automations on again is like enabling them: only what comes after counts. */
  updateSettings(
    projectId: string,
    patch: Partial<AutomationSettings>,
  ): Promise<AutomationSettings> {
    return this.#queue.run(projectId, async () => {
      const before = this.#store.settings(projectId)
      const settings = AutomationSettings.parse({ ...before, ...patch })
      this.#store.saveSettings(projectId, settings)
      this.events.publish({ type: 'automation.settings', projectId, settings })
      if (settings.enabled && !before.enabled) {
        const armed = this.#store.list(projectId).filter((a) => a.rule.enabled)
        for (const automation of armed) this.#store.arm(automation.id)
        if (armed.length) await this.#prime(projectId)
      }
      if (settings.enabled !== before.enabled) {
        this.#background(projectId, () => this.#executor.advanceAll(projectId))
      }
      return settings
    })
  }

  async status(projectId: string): Promise<AutomationStatus> {
    const health = this.#health.get(projectId)
    const stale = !health?.login || Date.now() - health.login.at > LOGIN_MS
    if (this.forge.supported(projectId) && (stale || health.readError)) {
      try {
        const name = await (await this.forge.client(projectId)).login()
        this.#setHealth(projectId, { login: { name, at: Date.now() }, readError: undefined })
      } catch (error) {
        this.#setHealth(projectId, { readError: errorInfo(forgeError(error)), login: undefined })
      }
    }
    return this.#statusView(projectId)
  }

  #statusView(projectId: string): AutomationStatus {
    const health = this.#health.get(projectId)
    return {
      forge: this.forge.supported(projectId),
      login: health?.login?.name,
      error: health?.readError ?? health?.writeError,
      lastAt: health?.lastAt,
    }
  }

  #setHealth(projectId: string, patch: Partial<ForgeHealth>) {
    const before = this.#health.get(projectId)
    const after = { ...before, ...patch }
    this.#health.set(projectId, after)
    const shown = (health?: ForgeHealth) =>
      JSON.stringify([health?.readError, health?.writeError, health?.login?.name, health?.lastAt])
    if (shown(before) === shown(after)) return
    const status = this.#statusView(projectId)
    this.events.publish({ type: 'automation.status', projectId, status })
  }

  // ── Automations ──────────────────────────────────────────────────────────

  list(projectId: string): Automation[] {
    const state = this.#state(projectId)
    return this.#store.list(projectId).map((a) => this.#view(a, state))
  }

  /** The automations of these projects. The forges are not called: their status is the last known. */
  overview(projectIds: Iterable<string>): ProjectAutomations[] {
    return [...projectIds].map((projectId) => ({
      projectId,
      automations: this.list(projectId),
      settings: this.#store.settings(projectId),
      status: this.#statusView(projectId),
      journal: this.#store.journal(projectId, OVERVIEW_JOURNAL_LINES),
    }))
  }

  #view(automation: StoredAutomation, state: ProjectState): Automation {
    const { id, projectId, rule, createdAt, updatedAt } = automation
    const latest = this.#store.latest(id)
    const active = rule.enabled && state.enabled && rule.trigger.type === 'schedule'
    const next =
      active && rule.trigger.type === 'schedule'
        ? nextDates(rule.trigger, new Date(), 1)[0]
        : undefined
    return {
      ...rule,
      id,
      projectId,
      createdAt,
      updatedAt,
      problem: automationProblem(rule, state),
      readError: rule.enabled ? this.#readErrors.get(id) : undefined,
      nextAt: next?.toISOString(),
      today: this.#store.countToday(id),
      lastExecution: latest && {
        id: latest.id,
        state: latest.state,
        title: latest.event.title,
        at: latest.createdAt,
      },
    }
  }

  #publish(projectId: string, id: string): Automation {
    const automation = this.#view(this.#store.get(projectId, id), this.#state(projectId))
    this.events.publish({ type: 'automation.updated', automation })
    return automation
  }

  /** `restoredId`: puts back a deleted automation, which finds its executions again. */
  create(projectId: string, input: AutomationInput, restoredId?: string): Promise<Automation> {
    return this.#queue.run(projectId, async () => {
      const rule = this.#checked(projectId, input)
      const { id } = this.#store.create(projectId, rule, restoredId)
      if (rule.enabled) await this.#prime(projectId)
      return this.#publish(projectId, id)
    })
  }

  /** A change counts for the next events; another trigger or filter starts from now. */
  update(projectId: string, id: string, input: AutomationInput): Promise<Automation> {
    return this.#queue.run(projectId, () => this.#update(projectId, id, input))
  }

  setEnabled(projectId: string, id: string, enabled: boolean): Promise<Automation> {
    return this.#queue.run(projectId, () => {
      const { rule } = this.#store.get(projectId, id)
      return this.#update(projectId, id, { ...rule, enabled })
    })
  }

  async #update(projectId: string, id: string, input: AutomationInput): Promise<Automation> {
    const before = this.#store.get(projectId, id).rule
    // One that no longer fits the board can still be switched off.
    const off = JSON.stringify({ ...before, enabled: false }) === JSON.stringify(input)
    const rule = off ? input : this.#checked(projectId, input)
    this.#store.update(id, { rule })
    const changed = JSON.stringify(before.trigger) !== JSON.stringify(rule.trigger)
    if (rule.enabled && (changed || !before.enabled)) {
      this.#store.arm(id)
      await this.#prime(projectId)
    }
    return this.#publish(projectId, id)
  }

  /** The executions going on end by themselves, and the journal stays. */
  delete(projectId: string, id: string): Promise<void> {
    return this.#queue.run(projectId, async () => {
      this.#store.get(projectId, id)
      this.#store.delete(id)
      this.#readAt.delete(id)
      this.#readErrors.delete(id)
      this.events.publish({ type: 'automation.deleted', projectId, id })
    })
  }

  /** The rule if it can run, a 400 error with the reason otherwise. */
  #checked(projectId: string, input: AutomationInput): AutomationInput {
    const rule = AutomationInput.parse(input)
    const problem = automationProblem(rule, this.#state(projectId))
    if (problem) throw httpError(400, problem)
    return rule
  }

  #assertProfilesKept(profiles: readonly AgentProfile[], owner: string) {
    const kept = withBuiltinProfiles(profiles)
    for (const project of this.projects.list(owner)) {
      for (const { rule } of this.#store.list(project.id)) {
        const role = automationProfile(rule)
        if (role && !findProfile(kept, role)) {
          throw conflict('profileStillUsed', { profile: role, project: project.name })
        }
      }
    }
  }

  // ── Reading the triggers ─────────────────────────────────────────────────

  async #pollProject(projectId: string, force = false) {
    if (this.#closing || this.projects.ownerOf(projectId) === undefined) return
    if (this.users.isDisabled(this.#owner(projectId))) return
    const pass = await this.#pass(projectId)
    if (!pass || !pass.state.enabled) return
    const { ciPollMinutes } = this.settings.instance()
    const due = this.#store
      .list(projectId)
      .filter((automation) => {
        if (!automation.rule.enabled) return false
        const every = triggerReader(automation.rule.trigger.type).intervalMs({ ciPollMinutes })
        const last = this.#readAt.get(automation.id) ?? 0
        return force || Date.now() - last >= every
      })
      // The merges last: they wait for the reviews of the same pass.
      .sort((a, b) => Number(isMerge(a)) - Number(isMerge(b)))
    for (const automation of due) {
      this.#readAt.set(automation.id, Date.now())
      await this.#reading(automation, pass, async () => {
        if (!automation.primed) await this.#recordExisting(automation, pass)
        await this.#read(automation, pass)
      })
    }
    const open = this.#store.open(projectId)
    if (!open.length) return
    // A merge that waits is read again at the pace of the forge; an agent, as soon as it can go.
    const last = this.#mergesAt.get(projectId) ?? 0
    if (force || Date.now() - last >= ciPollMinutes * 60_000) {
      this.#mergesAt.set(projectId, Date.now())
      await this.#executor.advanceAll(projectId, await pass.forge().catch(() => undefined))
    } else {
      for (const execution of open) {
        if (execution.rule.actions[0].type !== 'merge') await this.#executor.advance(execution)
      }
    }
  }

  /** Reads a trigger; whether its source answered shows on the project's forge or the automation. */
  async #reading({ id, projectId, rule }: StoredAutomation, pass: Pass, read: () => Promise<void>) {
    let readError: ErrorInfo | undefined
    try {
      await read()
    } catch (error) {
      readError = errorInfo(forgeError(error))
      this.log.warn({ err: error, project: projectId, automation: id }, 'trigger read')
    }
    if (triggerSpec(rule.trigger.type).needsForge) {
      const lastAt = readError ? undefined : { lastAt: pass.now.toISOString() }
      this.#setHealth(projectId, { readError, ...lastAt })
      // Left by the feed it read before.
      this.#readErrors.delete(id)
      return
    }
    const before = this.#readErrors.get(id)
    if (readError) this.#readErrors.set(id, readError)
    else this.#readErrors.delete(id)
    if (JSON.stringify(before) !== JSON.stringify(readError)) this.#publish(projectId, id)
  }

  async #pass(projectId: string): Promise<Pass | undefined> {
    const state = this.#state(projectId)
    if (state.project.status !== 'ready') return undefined
    let forge: Promise<ForgeSnapshot> | undefined
    return {
      state,
      settings: this.#store.settings(projectId),
      forge: () =>
        (forge ??= this.forge.client(projectId).then((client) => new ForgeSnapshot(client))),
      tickets: await this.tickets.list(projectId),
      now: new Date(),
    }
  }

  #context(automation: Pick<StoredAutomation, 'id' | 'rule'>, pass: Pass): ReadContext {
    return {
      project: pass.state.project,
      name: automation.rule.name,
      forge: pass.forge,
      hasTicket: (pr) =>
        linkedTicket(pass.tickets, { kind: 'pr', number: pr.number }, pr.headBranch) !== undefined,
      seen: (prefix) => this.#store.seenPrefix(automation.id, prefix),
      now: pass.now,
      upSince: this.#upSince,
    }
  }

  /** Records now what exists for the automations just enabled; later if their source is away. */
  async #prime(projectId: string) {
    if (!this.#store.settings(projectId).enabled) return
    try {
      const pass = await this.#pass(projectId)
      if (!pass) return
      for (const automation of this.#store.list(projectId)) {
        if (automation.rule.enabled && !automation.primed) {
          await this.#reading(automation, pass, () => this.#recordExisting(automation, pass))
        }
      }
    } catch (error) {
      this.log.warn({ err: error, project: projectId }, 'existing events not recorded yet')
      this.#setHealth(projectId, { readError: errorInfo(forgeError(error)) })
    }
  }

  /** What is already there when an automation is enabled triggers nothing. */
  async #recordExisting(automation: StoredAutomation, pass: Pass) {
    const { id, rule, armedAt } = automation
    const context = { ...this.#context(automation, pass), since: armedAt, baseline: true }
    for (const occurrence of await triggerReader(rule.trigger.type).read(rule.trigger, context)) {
      if (!isAfter(occurrence.bornAt, armedAt)) this.#store.markSeen(id, occurrence.key)
    }
    this.#store.update(id, { primed: true })
  }

  async #read(automation: StoredAutomation, pass: Pass) {
    const { id, rule, armedAt, readAt } = automation
    const reader = triggerReader(rule.trigger.type)
    const overlap = triggerSpec(rule.trigger.type).needsForge ? OVERLAP_MS : 0
    const since = readAt ? new Date(Date.parse(readAt) - overlap).toISOString() : armedAt
    const context = { ...this.#context(automation, pass), since }
    const missed: Occurrence[] = []
    for (const occurrence of await reader.read(rule.trigger, context)) {
      if (this.#store.seen(id, occurrence.key)) continue
      if (occurrence.at && !isAfter(occurrence.at, armedAt)) continue
      if (occurrence.silent || occurrence.missed) {
        this.#store.markSeen(id, occurrence.key)
        if (occurrence.missed) missed.push(occurrence)
        continue
      }
      if (await occurrence.matches()) await this.#handle(automation, occurrence, pass)
      else if (reader.once) this.#store.markSeen(id, occurrence.key)
    }
    if (missed.length) {
      const event = await missed.at(-1)!.event()
      this.#addEntry(automation, event, 'missed', { params: { count: missed.length } })
    }
    this.#store.update(id, { readAt: pass.now.toISOString() })
  }

  // ── Events ───────────────────────────────────────────────────────────────

  /** An event for the automation: an execution, or a line of the journal that says why not. */
  async #handle(automation: StoredAutomation, occurrence: Occurrence, pass: Pass) {
    const { id, rule, projectId } = automation
    const event = await occurrence.event().catch((error: unknown) => {
      if (forgeError(error).code !== 'forgeNotFound') throw error
      return undefined
    })
    // What it was about is gone.
    if (!event) return this.#store.markSeen(id, occurrence.key)
    const refused = (await occurrence.refused?.()) ?? this.#refusal(automation, event, pass.state)
    // Read before anything is recorded: if the forge fails here, the event comes back.
    const commits = event.target?.kind === 'pr' ? await this.#commits(event, pass) : undefined
    this.#store.markSeen(id, event.key)
    if (refused) {
      this.#addEntry(automation, event, 'refused', { reason: refused })
      return
    }
    if (rule.trigger.type === 'schedule') {
      const latest = this.#store.latest(id)
      if (latest && !isExecutionOver(latest.state)) {
        this.#addEntry(automation, event, 'overlap')
        return
      }
    }
    if (this.#store.countToday(id) >= rule.limits.perDay) {
      const first = !this.#store.loggedToday(id, 'dailyLimit')
      this.#addEntry(automation, event, 'dailyLimit', { params: { max: rule.limits.perDay } })
      if (first) {
        this.events.publish({
          type: 'automation.notice',
          projectId,
          reason: 'limit',
          automationId: id,
          automationName: rule.name,
          title: event.title,
        })
      }
      return
    }
    if (commits && (await this.#attempts(automation, event, commits)) >= rule.limits.attempts) {
      const params = { max: rule.limits.attempts }
      this.#addEntry(automation, event, 'attemptsLimit', { params })
      return
    }
    await this.#execute(automation, event, { pass, commits: commits?.map((c) => c.sha) })
  }

  /** Why the automation cannot handle the event: the board, the profiles, or who it comes from. */
  #refusal(
    { rule }: Pick<StoredAutomation, 'rule'>,
    event: AutomationEvent,
    state: ProjectState,
  ): ErrorInfo | undefined {
    return automationProblem(rule, state) ?? trustProblem(rule, state, event.trusted)
  }

  async #commits(event: AutomationEvent, pass: Pass) {
    return (await pass.forge()).commits(event.target!.number)
  }

  /**
   * Successive executions on the pull request without a new commit from outside Kanbrigade: going
   * back from the latest, until one that such a commit followed.
   */
  async #attempts(
    automation: StoredAutomation,
    event: AutomationEvent,
    commits: Awaited<ReturnType<ForgeSnapshot['commits']>>,
  ): Promise<number> {
    const own = await this.runs.agentCommits(automation.projectId, commits)
    let current = commits.map((c) => c.sha)
    let count = 0
    for (const { data } of this.#store.attempts(automation.id, `pr:${event.target!.number}`)) {
      const before = new Set(data.commits ?? [])
      // A commit that is gone since came from outside, or was replaced by one that did.
      const outside = current.some((sha) => !before.has(sha) && !own.has(sha))
      if (outside) break
      count++
      current = [...before]
    }
    return count
  }

  async #execute(
    automation: StoredAutomation,
    event: AutomationEvent,
    options: { pass: Pass; commits?: string[]; manual?: boolean; entry?: number },
  ): Promise<Execution> {
    const { pass, commits, manual = false, entry } = options
    const execution = this.#store.addExecution(automation, event, manual, { commits })
    this.events.publish({ type: 'automation.execution', execution: executionView(execution) })
    if (entry === undefined) {
      this.#addEntry(automation, event, 'started', { executionId: execution.id })
    } else {
      this.#store.linkEntry(entry, execution.id)
      this.#publishEntry(this.#store.entry(automation.projectId, entry))
    }
    const reader = triggerReader(automation.rule.trigger.type)
    if (reader.acknowledge) {
      await pass
        .forge()
        .then((forge) => reader.acknowledge!(event, forge))
        .catch((error: unknown) => this.log.warn({ err: error }, 'event not acknowledged'))
    }
    const forge =
      event.target?.kind === 'pr' ? await pass.forge().catch(() => undefined) : undefined
    const after = await this.#executor.advance(execution, forge)
    if (this.#store.find(automation.projectId, automation.id)) {
      this.#publish(automation.projectId, automation.id)
    }
    return after
  }

  #addEntry(
    automation: StoredAutomation,
    event: AutomationEvent,
    outcome: JournalOutcome,
    details?: Parameters<AutomationStore['addEntry']>[3],
  ) {
    this.#publishEntry(this.#store.addEntry(automation, event, outcome, details))
  }

  #publishEntry(row: JournalRow) {
    const kept = this.#store.find(row.projectId, row.automationId) !== undefined
    const entry = this.#store.entryView(row, kept)
    this.events.publish({ type: 'automation.journal', entry })
  }

  // ── By hand ──────────────────────────────────────────────────────────────

  /** What the trigger would give now, or its next dates. Nothing is launched nor recorded. */
  async preview(projectId: string, body: AutomationPreviewBody): Promise<AutomationPreview> {
    const { trigger, id } = body
    const problem =
      triggerProblem(trigger.type, this.forge.supported(projectId)) ??
      triggerSpec(trigger.type).problem(trigger)
    if (problem) throw httpError(400, problem)
    if (trigger.type === 'schedule') {
      const dates = nextDates(trigger, new Date(), 3).map((date) => date.toISOString())
      return { items: [], dates }
    }
    const pass = await this.#pass(projectId)
    if (!pass) return { items: [], dates: [] }
    const items: AutomationPreview['items'] = []
    try {
      for (const occurrence of await this.#current(trigger, pass, id)) {
        if (items.length >= PREVIEW_ITEMS) break
        if (!(await occurrence.matches()) || (await occurrence.refused?.())) continue
        const event = await occurrence.event()
        items.push({
          key: event.key,
          title: event.title,
          url: event.url,
          target: event.target,
          author: event.variables.author,
          handled: id !== undefined && this.#store.handled(id, event.key),
        })
      }
    } catch (error) {
      throw forgeError(error)
    }
    return { items, dates: [] }
  }

  /** What the source shows now, the latest first. */
  async #current(trigger: AutomationTrigger, pass: Pass, id = ''): Promise<Occurrence[]> {
    const rule = { name: '', trigger } as AutomationInput
    const context = this.#context({ id, rule }, pass)
    const found = await triggerReader(trigger.type).read(trigger, context)
    return found.sort((a, b) => (b.bornAt ?? '').localeCompare(a.bornAt ?? ''))
  }

  /**
   * Launches an automation by hand, on an item of its preview or right away for a schedule: the
   * limits and what was already handled do not count, the security rules do.
   */
  launch(projectId: string, id: string, key?: string): Promise<AutomationExecution> {
    return this.#queue.run(projectId, async () => {
      const automation = this.#store.get(projectId, id)
      const { trigger, name } = automation.rule
      const pass = await this.#launchPass(projectId)
      const reader = triggerReader(trigger.type)
      if (reader.launch) {
        return this.#launch(automation, reader.launch({ name, now: pass.now }), pass)
      }
      try {
        for (const occurrence of await this.#current(trigger, pass, id)) {
          if (occurrence.key !== key || !(await occurrence.matches())) continue
          const refused = await occurrence.refused?.()
          if (refused) throw httpError(409, refused)
          return await this.#launch(automation, await occurrence.event(), pass)
        }
      } catch (error) {
        throw forgeError(error)
      }
      throw conflict('automationItemGone')
    })
  }

  /** Launches the event of a journal line that was set aside. */
  launchEntry(projectId: string, entryId: number): Promise<AutomationExecution> {
    return this.#queue.run(projectId, async () => {
      const entry = this.#store.entry(projectId, entryId)
      if (entry.executionId) throw conflict('journalEntryNotFound')
      const automation = this.#store.get(projectId, entry.automationId)
      return this.#launch(automation, entry.event, await this.#launchPass(projectId), entryId)
    })
  }

  async #launchPass(projectId: string): Promise<Pass> {
    if (!this.#store.settings(projectId).enabled) throw conflict('automationsOff')
    const pass = await this.#pass(projectId)
    if (!pass) throw conflict('projectNotReady')
    return pass
  }

  async #launch(
    automation: StoredAutomation,
    event: AutomationEvent,
    pass: Pass,
    entry?: number,
  ): Promise<AutomationExecution> {
    const refused = this.#refusal(automation, event, pass.state)
    if (refused) throw httpError(409, refused)
    const commits =
      event.target?.kind === 'pr'
        ? (await this.#commits(event, pass).catch(() => [])).map((c) => c.sha)
        : undefined
    this.#store.markSeen(automation.id, event.key)
    const options = { pass, commits, manual: true, entry }
    return executionView(await this.#execute(automation, event, options))
  }

  // ── Executions ───────────────────────────────────────────────────────────

  executions(projectId: string, automationId?: string): AutomationExecution[] {
    this.projects.get(projectId)
    return this.#store.executions({ projectId, automationId }).map(executionView)
  }

  /** What is waiting or at work in these projects. */
  openExecutions(projectIds: ReadonlySet<string>): AutomationExecution[] {
    return this.#store
      .open()
      .filter((execution) => projectIds.has(execution.projectId))
      .map(executionView)
  }

  execution(projectId: string, id: string): AutomationExecutionDetail {
    const execution = this.#store.execution(id, projectId)
    const known = execution.runId && this.runs.projectOfRun(execution.runId)
    return executionDetail(execution, known ? this.runs.report(execution.runId!) : undefined)
  }

  /**
   * What the automation behind an event chose for its notifications, or undefined when there is
   * none. Its choices of now count, even for an execution in progress; those the execution keeps
   * if it was deleted since.
   */
  notifyOf(event: ServerEvent): AutomationNotify | undefined {
    const execution = this.#executionBehind(event)
    const from = event.type === 'automation.notice' ? event : execution
    const current = from && this.#store.find(from.projectId, from.automationId)
    return (current ?? execution)?.rule.notify
  }

  /** The execution that caused an event, if one did. */
  #executionBehind(event: ServerEvent): Execution | undefined {
    switch (event.type) {
      case 'automation.notice':
        return event.executionId ? this.#store.findExecution(event.executionId) : undefined
      case 'agent.question':
        return this.#executionOfRun(event.question.runId)
      case 'review.done':
        return this.#executionOfRun(event.review.runId)
      case 'pr.merged':
        return this.#store.mergeOf(event.projectId, event.url)
      default:
        return undefined
    }
  }

  #executionOfRun(runId: string): Execution | undefined {
    const { automation } = this.runs.get(runId)
    return automation && this.#store.findExecution(automation.executionId)
  }

  journal(projectId: string): JournalEntry[] {
    this.projects.get(projectId)
    return this.#store.journal(projectId)
  }

  approve(projectId: string, id: string): Promise<AutomationExecution> {
    return this.#queue.run(projectId, async () => {
      try {
        return executionView(await this.#executor.approve(this.#store.execution(id, projectId)))
      } catch (error) {
        throw forgeError(error)
      }
    })
  }

  reject(projectId: string, id: string): Promise<AutomationExecution> {
    return this.#queue.run(projectId, async () => {
      const execution = this.#store.execution(id, projectId)
      if (execution.state !== 'approval') throw conflict('executionStateChanged')
      const rejected = this.#executor.update(id, {
        state: 'abandoned',
        reason: { code: 'automationRejected' },
        step: { code: 'rejected' },
      })
      return executionView(rejected)
    })
  }

  /** Stops an execution, and its agent. */
  async cancel(projectId: string, id: string): Promise<AutomationExecution> {
    const execution = this.#store.execution(id, projectId)
    if (isExecutionOver(execution.state)) throw conflict('executionStateChanged')
    const active =
      execution.runId && ACTIVE_RUN_STATUSES.includes(this.runs.get(execution.runId).status)
    // Outside the queue: the end of the run goes through it.
    if (active) await this.runs.cancel(execution.runId!)
    return this.#queue.run(projectId, async () => {
      if (execution.runId) await this.#follow(execution.runId)
      const current = this.#store.execution(id)
      if (isExecutionOver(current.state)) return executionView(current)
      const stopped = this.#executor.update(id, {
        state: 'abandoned',
        reason: { code: 'automationStopped' },
        step: { code: 'stopped' },
      })
      // What waited behind it goes on.
      await this.#executor.advanceAll(projectId)
      return executionView(stopped)
    })
  }

  /** Handles the event of a failed or abandoned execution again, with today's automation. */
  retry(projectId: string, id: string): Promise<AutomationExecution> {
    return this.#queue.run(projectId, async () => {
      const execution = this.#store.execution(id, projectId)
      if (!['failed', 'abandoned'].includes(execution.state)) {
        throw conflict('executionStateChanged')
      }
      const automation = this.#store.get(projectId, execution.automationId)
      const pass = await this.#launchPass(projectId)
      const launched = await this.#launch(automation, execution.event, pass)
      const step = { code: 'retried' as const }
      this.#executor.update(id, { reason: execution.data.reason, step })
      return launched
    })
  }
}

/** Second precision, like the forges' dates. */
function isAfter(date: string | undefined, armedAt: string): boolean {
  if (!date) return false
  return Math.floor(Date.parse(date) / 1000) >= Math.floor(Date.parse(armedAt) / 1000)
}

const isMerge = ({ rule }: StoredAutomation) => rule.actions[0].type === 'merge'
