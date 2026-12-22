import type { ErrorInfo, ExecutionStep } from '@kanbrigade/shared'

/** What an execution did so far, stored as JSON: a new result needs no migration. */
export interface ExecutionData {
  /** Why it waits, failed or was abandoned. */
  reason?: ErrorInfo
  steps: ExecutionStep[]
  /** Commit of the pull request the execution is about. */
  headSha?: string
  /** Commits of the pull request when the event came: tells the new ones at the next event. */
  commits?: string[]
  /** Ticket created or moved, or the one the pull request is linked to. */
  ticketId?: number
  /** Tickets the agent created. */
  tickets?: number[]
  prUrl?: string
  outdated?: boolean
}
