import { setTimeout as sleep } from 'node:timers/promises'
import {
  ACTIVE_RUN_STATUSES,
  automationProblem,
  findProfile,
  isExecutionOver,
  isTrusted,
  problemText,
  profileName,
  startsAgent,
  trustProblem,
  type AgentAction,
  type AgentRun,
  type AutomationContext,
  type AutomationTarget,
  type ErrorCode,
  type ErrorInfo,
  type MergeAction,
  type Project,
  type ReviewAction,
  type RunAutomation,
  type ServerEvent,
  type Settings,
  type Ticket,
} from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { automationRequest, automationTicket } from '../agents/prompts.js'
import type { EventBus } from '../events/event-bus.js'
import type { ForgeClient, PullRequestInfo } from '../forges/forge-client.js'
import { forgeError, type ForgeService } from '../forges/forge-service.js'
import { errorInfo, httpError, HttpError } from '../lib/http-error.js'
import type { Workspaces } from '../projects/workspaces.js'
import type { RunService } from '../runs/run-service.js'
import type { TicketService } from '../tickets/ticket-service.js'
import { executionView, type AutomationStore, type Execution } from './automation-store.js'
import { ForgeSnapshot } from './forge-snapshot.js'
import { published, reviewBody, ticketBody } from './forge-texts.js'
import { linkedTicket } from './linked-ticket.js'
import { decideMerge } from './merge-decision.js'

/** What the executor needs of a project, read when it acts: the board may have changed. */
export interface ProjectState extends AutomationContext {
  project: Project
  settings: Settings
  /** Main switch of the automations. */
  enabled: boolean
}

type UpdatePatch = Parameters<AutomationStore['updateExecution']>[1]
type Notice = Extract<ServerEvent, { type: 'automation.notice' }>
type NoticeReason = 'approval' | 'merged' | 'done' | 'failed'

const TITLE_LENGTH = 200
/** GitHub works out the conflicts again for a few seconds after each merge in the target branch. */
const CONFLICT_READS = 10
const CONFLICT_READ_MS = 1000

/**
 * Carries the executions from the event to their end: waits for the target to be free, launches
 * the agent, creates the ticket or merges, then reads the result. Its methods are called one at a
 * time per project, by `AutomationService`.
 */
export class AutomationExecutor {
  constructor(
    private readonly store: AutomationStore,
    private readonly events: EventBus,
    private readonly tickets: TicketService,
    private readonly runs: RunService,
    private readonly forge: ForgeService,
    private readonly workspaces: Workspaces,
    private readonly stateOf: (projectId: string) => ProjectState,
    /** A write on the forge worked (no error) or not: shown on the project's page. */
    private readonly onWrite: (projectId: string, error?: ErrorInfo) => void,
    private readonly log: FastifyBaseLogger,
  ) {}

  update(id: string, patch: UpdatePatch): Execution {
    const execution = this.store.updateExecution(id, patch)
    this.events.publish({ type: 'automation.execution', execution: executionView(execution) })
    return execution
  }

  /** Moves on every execution of the project that waits. */
  async advanceAll(projectId: string, snapshot?: ForgeSnapshot) {
    for (const execution of this.store.open(projectId)) await this.advance(execution, snapshot)
  }

  /** Does what the execution waits for, if it can be done now; its agent goes on by itself. */
  async advance(execution: Execution, snapshot?: ForgeSnapshot): Promise<Execution> {
    if (execution.runId) return execution
    const state = this.stateOf(execution.projectId)
    if (!state.enabled) return this.#wait(execution, 'automationsOff')
    const [action] = execution.rule.actions
    try {
      if (action.type === 'merge') return await this.#merge(execution, action, { snapshot })
      const blocker = await this.#blocker(execution)
      if (blocker) return this.#wait(execution, blocker)
      // The board or the profiles may have changed since the automation was saved.
      const problem =
        automationProblem(execution.rule, state) ??
        trustProblem(execution.rule, state, execution.event.trusted)
      if (problem) return this.#fail(execution, problem)
      const pr = await this.#pullRequest(execution, snapshot)
      if (pr instanceof HttpError) return this.#unread(execution, pr)
      if (pr && pr.state !== 'open') return this.#abandon(execution, 'automationPrClosed')
      if (pr && !pr.sameRepo) return this.#abandon(execution, 'automationPrFork')
      return execution.rule.ticket.mode === 'create'
        ? await this.#createTicket(execution, state, pr)
        : await this.#launch(execution, action, state, pr)
    } catch (error) {
      if (error instanceof HttpError && error.statusCode === 409) {
        return this.#wait(execution, errorInfo(error))
      }
      // Nothing was merged: the pull request is looked at again at the next pass.
      if (action.type === 'merge') return this.#unread(execution, forgeError(error))
      this.log.warn({ err: error, execution: execution.id }, 'automation execution failed')
      return this.#fail(execution, errorInfo(forgeError(error)))
    }
  }

  // ── Waiting ──────────────────────────────────────────────────────────────

  #wait(execution: Execution, reason: ErrorCode | ErrorInfo | undefined): Execution {
    const info = typeof reason === 'string' ? { code: reason } : reason
    const same = JSON.stringify(execution.data.reason) === JSON.stringify(info)
    if (same || execution.state === 'approval') return execution
    return this.update(execution.id, { reason: info })
  }

  /** The forge does not answer: later, maybe. A pull request that is gone is not waited for. */
  #unread(execution: Execution, error: HttpError): Execution {
    const reason = errorInfo(error)
    return reason.code === 'forgeNotFound'
      ? this.#abandon(execution, reason)
      : this.#wait(execution, reason)
  }

  #fail(execution: Execution, reason: ErrorInfo, patch: UpdatePatch = {}): Execution {
    const failed = this.update(execution.id, { ...patch, state: 'failed', reason })
    this.#notice(failed, 'failed')
    return failed
  }

  #abandon(execution: Execution, reason: ErrorCode | ErrorInfo): Execution {
    const info = typeof reason === 'string' ? { code: reason } : reason
    return this.update(execution.id, { state: 'abandoned', reason: info })
  }

  /** The execution gave its result. */
  #done(execution: Execution, { step, data }: Pick<UpdatePatch, 'step' | 'data'>): Execution {
    const done = this.update(execution.id, { state: 'done', step, data })
    this.#notice(done, 'done', {
      code: step?.code,
      ticketId: done.data.ticketId,
      tickets: done.data.tickets?.length ?? 0,
    })
    return done
  }

  #notice(execution: Execution, reason: NoticeReason, result?: Notice['result']) {
    this.events.publish({
      type: 'automation.notice',
      projectId: execution.projectId,
      reason,
      automationId: execution.automationId,
      automationName: execution.rule.name,
      title: execution.event.title,
      executionId: execution.id,
      result,
    })
  }

  /** Why no agent may start on the target yet: one at a time, in the order of the events. */
  async #blocker(execution: Execution): Promise<ErrorCode | undefined> {
    const { projectId, event } = execution
    if (!event.target) return undefined
    const ahead = this.store
      .open(projectId)
      .filter((e) => e.target === execution.target && e.rule.actions[0].type !== 'merge')
    const mine = ahead.findIndex((e) => e.id === execution.id)
    const busy = ahead.some((e, i) => e.id !== execution.id && (e.runId !== null || i < mine))
    if (busy) return 'automationAgentBusy'
    const run = await this.#workingTicket(projectId, event.target, event.pr?.branch)
    return run ? 'automationAgentBusy' : undefined
  }

  /** The active run on the ticket the target belongs to, if there is one. */
  async #workingTicket(
    projectId: string,
    target: AutomationTarget,
    branch?: string,
  ): Promise<AgentRun | undefined> {
    const ticket = await this.#ticketOf(projectId, target, branch)
    return (
      ticket && this.runs.list({ projectId, ticketId: ticket.id, status: ACTIVE_RUN_STATUSES })[0]
    )
  }

  async #ticketOf(projectId: string, target: AutomationTarget, branch?: string) {
    return linkedTicket(await this.tickets.list(projectId), target, branch)
  }

  async #pullRequest(
    execution: Execution,
    snapshot?: ForgeSnapshot,
  ): Promise<PullRequestInfo | HttpError | undefined> {
    const { target } = execution.event
    if (target?.kind !== 'pr') return undefined
    try {
      const forge = snapshot ?? new ForgeSnapshot(await this.forge.client(execution.projectId))
      return await forge.pull(target.number)
    } catch (error) {
      return forgeError(error)
    }
  }

  // ── Ticket ───────────────────────────────────────────────────────────────

  /**
   * The board takes over: the execution ends there. The ticket a pull request already has moves
   * instead of getting a double.
   */
  async #createTicket(
    execution: Execution,
    state: ProjectState,
    pr: PullRequestInfo | undefined,
  ): Promise<Execution> {
    const { projectId, event, rule } = execution
    const { column } = rule.ticket
    const [action] = rule.actions
    const instructions = action.type === 'merge' ? '' : action.instructions
    const { language } = state.settings
    const linked = pr && (await this.#ticketOf(projectId, execution.event.target!, pr.headBranch))
    if (linked) {
      const starts = state.project.autoRun && startsAgent(state.workflow, column)
      await this.runs.transition(projectId, linked.id, {
        to: column,
        run: starts ? { instructions: automationRequest(event, instructions, language) } : false,
      })
      return this.#done(execution, {
        step: { code: 'ticketMoved', params: { id: linked.id } },
        data: { ticketId: linked.id },
      })
    }

    const { target } = event
    const ticket = await this.tickets.create(
      projectId,
      {
        title: (event.title.trim() || rule.name).slice(0, TITLE_LENGTH),
        body: ticketBody(automationTicket(event, instructions, language), event.url, language),
        status: column,
      },
      {
        ...(target &&
          event.url && { source: { kind: target.kind, number: target.number, url: event.url } }),
        ...(pr && { branch: pr.headBranch, prUrl: pr.url }),
      },
    )
    // Its CI shows on the board without waiting for the next poll.
    if (pr) void this.forge.refresh(projectId, ticket.id).catch(() => undefined)
    return this.#done(execution, {
      step: { code: 'ticketCreated', params: { id: ticket.id } },
      data: { ticketId: ticket.id },
    })
  }

  // ── Agent ────────────────────────────────────────────────────────────────

  async #launch(
    execution: Execution,
    action: AgentAction | ReviewAction,
    state: ProjectState,
    pr: PullRequestInfo | undefined,
  ): Promise<Execution> {
    const { projectId, event, rule } = execution
    const output = action.type === 'review' ? 'review' : contextualOutput(action, event.target)
    const subject = pr && {
      kind: 'pr' as const,
      number: pr.number,
      url: pr.url,
      branch: pr.headBranch,
      base: pr.baseBranch,
    }
    const linked = pr && (await this.#ticketOf(projectId, event.target!, pr.headBranch))
    const automation: RunAutomation = {
      executionId: execution.id,
      output,
      readOnly: !isTrusted(rule, event.trusted),
      pr: subject,
      issue:
        event.target?.kind === 'issue' && event.url
          ? { number: event.target.number, url: event.url }
          : undefined,
      tickets:
        rule.ticket.mode === 'agent'
          ? { column: rule.ticket.column, max: rule.ticket.max }
          : undefined,
      created: [],
    }
    const run = this.runs.startForAutomation(projectId, {
      subject: linked ? { kind: 'ticket', ticketId: linked.id } : (subject ?? { kind: 'project' }),
      title: (event.title.trim() || rule.name).slice(0, TITLE_LENGTH),
      role: action.profile,
      request: automationRequest(event, action.instructions, state.settings.language),
      automation,
    })
    this.update(execution.id, {
      runId: run.id,
      data: { headSha: pr?.headSha, ticketId: linked?.id },
    })
    await this.follow(this.runs.get(run.id))
    return this.store.execution(execution.id)
  }

  /** Follows the run of an execution: its questions, then its end. */
  async follow(run: AgentRun): Promise<void> {
    const execution = run.automation && this.store.findExecution(run.automation.executionId)
    if (!execution || execution.runId !== run.id || isExecutionOver(execution.state)) return
    if (!ACTIVE_RUN_STATUSES.includes(run.status)) {
      await this.#settle(execution, run)
      return
    }
    // In the queue of the agents, at work, or paused.
    const state =
      run.status === 'waiting_input' ? 'question' : run.status === 'queued' ? 'waiting' : 'running'
    if (state === execution.state) return
    const started = execution.data.steps.some((s) => s.code === 'agentStarted')
    const step =
      state === 'question'
        ? { code: 'questionAsked' as const }
        : execution.state === 'question'
          ? { code: 'questionAnswered' as const }
          : started
            ? undefined
            : { code: 'agentStarted' as const, params: { profile: run.role } }
    this.update(execution.id, { state, step })
  }

  async #settle(execution: Execution, run: AgentRun) {
    const { created, prUrl } = run.automation!
    const data = { tickets: created, prUrl, headSha: run.startSha ?? execution.data.headSha }
    if (run.status === 'cancelled') {
      const reason = { code: 'automationStopped' }
      const step = { code: 'stopped' as const }
      this.update(execution.id, { state: 'abandoned', reason, step, data })
      return
    }
    if (run.status !== 'succeeded') {
      const reason =
        run.status === 'interrupted'
          ? { code: 'automationInterrupted' }
          : { code: 'automationRunFailed', params: { detail: run.result ?? '' } }
      this.#fail(execution, reason, { data })
      return
    }
    this.update(execution.id, { step: { code: 'agentFinished' }, data })
    try {
      const done = await this.#result(execution, run)
      if ('failure' in done) {
        this.#fail(execution, { code: done.failure }, { data: done.data })
        return
      }
      this.#done(execution, done)
      if (run.workdir) await this.#removeWorktree(execution.projectId, run.workdir)
    } catch (error) {
      // The agent did its part: its text stays readable in the execution.
      this.log.warn({ err: error, execution: execution.id }, 'result not published')
      this.#fail(execution, errorInfo(forgeError(error)))
    }
  }

  /** What the run gave, against what the automation expects of it. */
  async #result(
    execution: Execution,
    run: AgentRun,
  ): Promise<
    | { step?: UpdatePatch['step']; data?: UpdatePatch['data'] }
    | { failure: ErrorCode; data?: UpdatePatch['data'] }
  > {
    const { projectId, event, rule } = execution
    const { output, pr } = run.automation!
    const [action] = rule.actions
    const { settings, project } = this.stateOf(projectId)
    const played = findProfile(settings.agentProfiles, run.role)
    const profile = played ? profileName(played, settings.language) : run.role
    const publish = action.type !== 'merge' && action.publish

    if (output === 'report') {
      const report = this.runs.report(run.id)
      if (!publish || !event.target || !report) return {}
      const body = published(report, profile, settings.language)
      await this.#write(projectId, (client) => client.comment(event.target!, body))
      return { step: { code: 'reportPublished' } }
    }

    if (output === 'review') {
      const review = this.runs.review(run.id)
      if (!review || !pr) return { failure: 'automationNoReview' }
      const sha = run.startSha ?? execution.data.headSha!
      const client = await this.forge.client(projectId)
      const outdated = (await client.getPullRequest(pr.number)).headSha !== sha
      const data = { outdated }
      if (!publish) return { step: { code: outdated ? 'reviewOutdated' : 'reviewSubmitted' }, data }
      const body = reviewBody(review, outdated ? sha : undefined, profile, settings.language)
      await this.#write(projectId, (c) => c.postReview(pr.number, { sha, body }))
      return { step: { code: outdated ? 'reviewOutdated' : 'reviewPublished' }, data }
    }

    const dir = run.workdir!
    const base = pr?.base ?? project.defaultBranch
    const commits = await this.workspaces.commitsSince(dir, run.startSha!, base)
    if (output === 'newPr') {
      const { prUrl } = run.automation!
      if (prUrl) return { step: { code: 'pullRequestOpened' }, data: { prUrl } }
      if (!commits.length) return { step: { code: 'nothingToChange' } }
      // Opened without being recorded.
      const branch = await this.workspaces.branch(dir)
      const client = await this.forge.client(projectId)
      const found = branch && (await client.findPullRequest(branch))
      if (!found) return { failure: 'automationNoPullRequest' }
      return { step: { code: 'pullRequestOpened' }, data: { prUrl: found.url } }
    }
    const data = { prUrl: pr!.url }
    if (!commits.length) return { step: { code: 'nothingToChange' }, data }
    if (!(await this.workspaces.isPushed(projectId, dir, pr!.branch))) {
      return { failure: 'automationNotPushed', data }
    }
    if (execution.data.ticketId) await this.#syncTicket(projectId, execution.data.ticketId)
    return { step: { code: 'pushed', params: { commits: commits.length } }, data }
  }

  /** The ticket's own worktree follows what was pushed on its pull request. */
  async #syncTicket(projectId: string, ticketId: number) {
    try {
      const ticket = await this.tickets.get(projectId, ticketId)
      const dir = this.workspaces.worktreeDir(projectId, ticket)
      if (ticket.branch) await this.workspaces.fastForward(projectId, dir, ticket.branch)
    } catch (error) {
      this.log.warn({ err: error, ticket: ticketId }, 'ticket worktree not updated')
    }
  }

  async #removeWorktree(projectId: string, dir: string) {
    await this.workspaces
      .removeWorktree(projectId, dir, { force: true, deleteBranch: true })
      .catch((error: unknown) => this.log.warn({ err: error, dir }, 'worktree not removed'))
  }

  // ── Merge ────────────────────────────────────────────────────────────────

  /** The user agrees: every condition is checked again on the way. */
  async approve(execution: Execution): Promise<Execution> {
    if (!this.stateOf(execution.projectId).enabled) throw httpError(409, { code: 'automationsOff' })
    const [action] = execution.rule.actions
    if (execution.state !== 'approval' || action.type !== 'merge') {
      throw httpError(409, { code: 'executionStateChanged' })
    }
    const after = await this.#merge(execution, action, { approved: true })
    if (after.state === 'done') return after
    throw httpError(409, after.data.reason ?? { code: 'executionStateChanged' })
  }

  async #merge(
    execution: Execution,
    action: MergeAction,
    options: { snapshot?: ForgeSnapshot; approved?: boolean },
  ): Promise<Execution> {
    const { projectId, event } = execution
    const number = event.target!.number
    // Read again before merging: the snapshot of a pass may be a few seconds old.
    const forge = options.approved ? undefined : options.snapshot
    const snapshot = forge ?? new ForgeSnapshot(await this.forge.client(projectId))
    const pr = options.approved
      ? await this.#settledPull(snapshot, number)
      : await snapshot.pull(number)
    const ticket = await this.#ticketOf(projectId, event.target!, pr.headBranch)
    const latest = this.runs.latestReview(projectId, number, ticket?.id)
    const decision = decideMerge({
      action,
      expectedSha: execution.data.headSha!,
      pr,
      ciPassed: (await snapshot.ci(pr)).state === 'success',
      working: await this.#working(execution, pr),
      review: latest && {
        blocking: latest.review.remarks.some((r) => r.level === 'bloquant'),
        sha: latest.sha,
      },
      trusted: isTrusted(execution.rule, event.trusted),
      modified:
        action.approval === 'modified' && (await this.#modified(projectId, pr, ticket, snapshot)),
      approved: options.approved ?? false,
    })
    switch (decision.do) {
      case 'abandon':
        return this.#abandon(execution, decision.reason!)
      case 'wait':
        if (options.approved)
          throw httpError(409, decision.reason ?? { code: 'executionStateChanged' })
        return this.#wait(execution, decision.reason)
      case 'ask': {
        if (execution.state === 'approval') return execution
        const asked = this.update(execution.id, {
          state: 'approval',
          step: { code: 'approvalAsked' },
        })
        this.#notice(asked, 'approval')
        return asked
      }
      case 'merge':
        return this.#doMerge(execution, action, pr, ticket, options.approved ?? false)
    }
  }

  /** The pull request once the forge knows its conflicts: the user who approves is waiting. */
  async #settledPull(snapshot: ForgeSnapshot, number: number): Promise<PullRequestInfo> {
    let pr = await snapshot.pull(number)
    for (let reads = 1; reads < CONFLICT_READS; reads++) {
      if (pr.state !== 'open' || pr.conflicts !== undefined) break
      await sleep(CONFLICT_READ_MS)
      pr = await snapshot.client.getPullRequest(number)
    }
    return pr
  }

  async #doMerge(
    execution: Execution,
    { method }: MergeAction,
    pr: PullRequestInfo,
    ticket: Ticket | undefined,
    approved: boolean,
  ): Promise<Execution> {
    const { projectId } = execution
    if (approved) this.update(execution.id, { step: { code: 'approved' } })
    try {
      await this.#write(projectId, (client) => client.merge(pr.number, { method, sha: pr.headSha }))
    } catch (error) {
      const client = await this.forge.client(projectId)
      const now = await client.getPullRequest(pr.number).catch(() => undefined)
      if (now && now.headSha !== pr.headSha) return this.#abandon(execution, 'automationNewCommit')
      const refusal = errorInfo(forgeError(error))
      const detail =
        refusal.code === 'forgeFailed' ? String(refusal.params?.detail) : problemText(refusal)
      return this.#fail(execution, { code: 'automationMergeRefused', params: { detail } })
    }
    const merged = this.update(execution.id, {
      state: 'done',
      step: { code: 'merged', params: { method } },
      data: { prUrl: pr.url },
    })
    this.#notice(merged, 'merged')
    // The ticket goes to the end of the board without waiting for the next poll.
    if (ticket) void this.forge.refresh(projectId, ticket.id).catch(() => undefined)
    return merged
  }

  /** An agent works on the pull request, or an event before this one will launch one. */
  async #working(
    execution: Execution,
    pr: PullRequestInfo,
  ): Promise<'review' | 'agent' | undefined> {
    const others = this.store
      .open(execution.projectId)
      .filter((e) => e.target === execution.target && e.rule.actions[0].type !== 'merge')
    if (others.some((e) => e.rule.actions[0].type === 'review')) return 'review'
    if (others.length) return 'agent'
    const target = execution.event.target!
    const run = await this.#workingTicket(execution.projectId, target, pr.headBranch)
    if (!run) return undefined
    const { settings } = this.stateOf(execution.projectId)
    const profile = settings.agentProfiles.find((p) => p.id === run.role)
    return profile?.tools.includes('submit_review') ? 'review' : 'agent'
  }

  /** The pull request holds a commit of Kanbrigade, or Kanbrigade opened it. */
  async #modified(
    projectId: string,
    pr: PullRequestInfo,
    ticket: Ticket | undefined,
    snapshot: ForgeSnapshot,
  ): Promise<boolean> {
    // A ticket created from the pull request did not open it.
    if (ticket && ticket.source?.kind !== 'pr') return true
    if (this.store.openedPr(projectId, pr.url)) return true
    const commits = await snapshot.commits(pr.number)
    return (await this.runs.agentCommits(projectId, commits)).size > 0
  }

  /** Writes on the forge; the outcome tells whether the account has the rights it takes. */
  async #write(projectId: string, write: (client: ForgeClient) => Promise<void>) {
    try {
      await write(await this.forge.client(projectId))
      this.onWrite(projectId)
    } catch (error) {
      const info = errorInfo(forgeError(error))
      if (['forgeTokenRejected', 'forgeAccessDenied'].includes(info.code)) {
        this.onWrite(projectId, info)
      }
      throw error
    }
  }
}

/** Result of a request: a new pull request from an issue, a push on its own from another. */
function contextualOutput(
  action: AgentAction,
  target: AutomationTarget | undefined,
): Exclude<AgentAction['output'], 'context'> {
  if (action.output !== 'context') return action.output
  return target?.kind === 'pr' ? 'push' : 'newPr'
}
