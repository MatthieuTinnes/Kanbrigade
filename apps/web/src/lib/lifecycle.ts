import {
  ACTIVE_RUN_STATUSES,
  columnRole,
  DEFAULT_COLUMNS,
  type AgentRun,
  type ColumnId,
  type Review,
  type ReviewRemark,
  type TicketForgeStatus,
} from '@kanbrigade/shared'

/** What the agent of a step did last. */
export type StepRun = 'running' | 'question' | 'succeeded' | 'failed'

/** Situation of the ticket, a `lifecycle.state.*` sentence. */
export type LifecycleState =
  | 'backlog'
  | 'running'
  | 'question'
  | 'specIdle'
  | 'specDone'
  | 'ready'
  | 'devIdle'
  | 'devDone'
  | 'failed'
  | 'reviewIdle'
  | 'blocking'
  | 'ciFailed'
  | 'reviewOk'
  | 'done'

/** The primary button: open the active run, or move the ticket (`lifecycle.action.*`). */
export type NextAction =
  | { kind: 'view' | 'answer' }
  | {
      kind: 'move'
      to: ColumnId
      label:
        | 'startSpec'
        | 'restartSpec'
        | 'approveSpec'
        | 'startDev'
        | 'restartDev'
        | 'startReview'
        | 'restartReview'
        | 'sendBack'
        | 'approve'
      /** Instructions the transition panel starts with. */
      prefill?: 'review' | 'ci'
    }

export interface Lifecycle {
  state: LifecycleState
  next?: NextAction
  /** Run still going on the ticket: the bar offers to stop it. */
  active?: AgentRun
  /** Last run of the current column's agent, when it is the ticket's last run. */
  stepRun?: StepRun
}

export interface LifecycleInput {
  status: ColumnId
  /** The ticket's runs, latest first. */
  runs: AgentRun[]
  /** Latest review of the agent. */
  review?: Review
  forge?: TicketForgeStatus
}

export function stepRun(run: AgentRun): StepRun {
  if (run.status === 'waiting_input') return 'question'
  if (ACTIVE_RUN_STATUSES.includes(run.status)) return 'running'
  return run.status === 'succeeded' ? 'succeeded' : 'failed'
}

/** Where the ticket stands, and the step the user most likely wants next. */
export function lifecycle({ status, runs, review, forge }: LifecycleInput): Lifecycle {
  const latest = runs[0]
  const active = runs.find((r) => ACTIVE_RUN_STATUSES.includes(r.status))
  if (active) {
    const question = active.status === 'waiting_input'
    return {
      state: question ? 'question' : 'running',
      next: { kind: question ? 'answer' : 'view' },
      active,
      stepRun: active.role === columnRole(status) ? stepRun(active) : undefined,
    }
  }
  // Only the latest run tells about the current step: an older one belongs to a previous pass.
  const last = latest && latest.role === columnRole(status) ? stepRun(latest) : undefined
  const result = (state: LifecycleState, next?: NextAction): Lifecycle => ({
    state,
    next,
    stepRun: last,
  })
  switch (status) {
    case 'backlog':
      return result('backlog', { kind: 'move', to: 'spec', label: 'startSpec' })
    case 'spec':
      if (last === 'succeeded') {
        return result('specDone', { kind: 'move', to: 'ready', label: 'approveSpec' })
      }
      if (last === 'failed') {
        return result('failed', { kind: 'move', to: 'spec', label: 'restartSpec' })
      }
      return result('specIdle', { kind: 'move', to: 'spec', label: 'startSpec' })
    case 'ready':
      return result('ready', { kind: 'move', to: 'dev', label: 'startDev' })
    case 'dev':
      if (last === 'succeeded') {
        return result('devDone', { kind: 'move', to: 'review', label: 'startReview' })
      }
      if (last === 'failed') {
        return result('failed', { kind: 'move', to: 'dev', label: 'restartDev' })
      }
      return result('devIdle', { kind: 'move', to: 'dev', label: 'startDev' })
    case 'review':
      if (forge?.state === 'open' && forge.ci === 'failure') {
        return result('ciFailed', { kind: 'move', to: 'dev', label: 'sendBack', prefill: 'ci' })
      }
      if (last === 'failed') {
        return result('failed', { kind: 'move', to: 'review', label: 'restartReview' })
      }
      if (last !== 'succeeded') {
        return result('reviewIdle', { kind: 'move', to: 'review', label: 'startReview' })
      }
      if (review?.runId === latest?.id && blockingRemarks(review).length) {
        return result('blocking', {
          kind: 'move',
          to: 'dev',
          label: 'sendBack',
          prefill: 'review',
        })
      }
      return result('reviewOk', { kind: 'move', to: 'done', label: 'approve' })
    case 'done':
      return result('done')
  }
}

export function blockingRemarks(review: Pick<Review, 'remarks'> | undefined): ReviewRemark[] {
  return review?.remarks.filter((r) => r.level === 'bloquant') ?? []
}

/** A remark as a line of the dev agent's instructions. */
export function remarkLine(remark: ReviewRemark): string {
  return `- ${remark.file ? `${remark.file} : ` : ''}${remark.text}`
}

/** Index of the ticket's column in the board, for the steps before and after it. */
export function columnIndex(status: ColumnId): number {
  return DEFAULT_COLUMNS.findIndex((c) => c.id === status)
}
