import {
  ACTIVE_RUN_STATUSES,
  boardColumn,
  findColumn,
  nextColumn,
  type AgentRun,
  type ColumnId,
  type Review,
  type ReviewRemark,
  type TicketForgeStatus,
  type Workflow,
} from '@kanbrigade/shared'

/** What the agent of a step did last. */
export type StepRun = 'running' | 'question' | 'succeeded' | 'failed'

/** Situation of the ticket, a `lifecycle.state.*` sentence. */
export type LifecycleState =
  | 'waiting'
  | 'running'
  | 'question'
  | 'idle'
  | 'agentDone'
  | 'failed'
  | 'blocking'
  | 'ciFailed'
  | 'done'

/** The primary button: open the active run, or move the ticket (`lifecycle.action.*`). */
export type NextAction =
  | { kind: 'view' | 'answer' }
  | {
      kind: 'move'
      to: ColumnId
      /**
       * `start` / `restart`: the agent of `to`; `approve`: the column's agent is done;
       * `sendBack`: blocking review or failing CI; `moveNext`: a column without agent.
       */
      label: 'start' | 'restart' | 'approve' | 'sendBack' | 'moveNext'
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
  workflow: Workflow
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
export function lifecycle({ workflow, status, runs, review, forge }: LifecycleInput): Lifecycle {
  const column = findColumn(workflow, boardColumn(workflow, status))!
  const latest = runs[0]
  const active = runs.find((r) => ACTIVE_RUN_STATUSES.includes(r.status))
  if (active) {
    const question = active.status === 'waiting_input'
    return {
      state: question ? 'question' : 'running',
      next: { kind: question ? 'answer' : 'view' },
      active,
      stepRun: active.role === column.agent ? stepRun(active) : undefined,
    }
  }
  // Only the latest run tells about the current step: an older one belongs to a previous pass.
  const last = latest && latest.role === column.agent ? stepRun(latest) : undefined
  const result = (state: LifecycleState, next?: NextAction): Lifecycle => ({
    state,
    next,
    stepRun: last,
  })
  const move = (to: ColumnId, label: Extract<NextAction, { kind: 'move' }>['label']) =>
    ({ kind: 'move', to, label }) as const

  if (!column.agent) {
    if (column.id === workflow.done) return result('done')
    const next = nextColumn(workflow, column.id)
    if (!next) return result('waiting')
    return result('waiting', move(next.id, next.agent ? 'start' : 'moveNext'))
  }

  const back = column.onBlocking
  if (back && forge?.state === 'open' && forge.ci === 'failure') {
    return result('ciFailed', { ...move(back, 'sendBack'), prefill: 'ci' })
  }
  if (last === 'failed') return result('failed', move(column.id, 'restart'))
  if (last !== 'succeeded') return result('idle', move(column.id, 'start'))
  // Back after a rework, the remarks of an older review are stale: the last run is this one.
  if (back && review?.runId === latest?.id && blockingRemarks(review).length) {
    return result('blocking', { ...move(back, 'sendBack'), prefill: 'review' })
  }
  const target = column.onSuccess ?? nextColumn(workflow, column.id)?.id
  return result('agentDone', target ? move(target, 'approve') : undefined)
}

export function blockingRemarks(review: Pick<Review, 'remarks'> | undefined): ReviewRemark[] {
  return review?.remarks.filter((r) => r.level === 'bloquant') ?? []
}

/** A remark as a line of the dev agent's instructions. */
export function remarkLine(remark: ReviewRemark): string {
  return `- ${remark.file ? `${remark.file} : ` : ''}${remark.text}`
}

/** Index of the ticket's column in the board, for the steps before and after it. */
export function columnIndex(workflow: Workflow, status: ColumnId): number {
  return workflow.columns.findIndex((c) => c.id === boardColumn(workflow, status))
}
