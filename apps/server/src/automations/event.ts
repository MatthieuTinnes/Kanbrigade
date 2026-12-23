import type { AutomationTarget, EventVariable } from '@kanbrigade/shared'

/**
 * Something a trigger noticed, in the one shape the rest of the engine knows: a trigger only
 * reads its source and describes what happened. Stored with the executions and the journal.
 */
export interface AutomationEvent {
  /** Identifies the event for its automation, which handles it once. */
  key: string
  title: string
  url?: string
  /** What the instructions can use, and what the agent reads. */
  variables: Partial<Record<EventVariable, string>>
  /**
   * Someone the project trusts vouches for it; otherwise its agents only read, unless the
   * automation trusts the events from outside (`isTrusted`).
   */
  trusted: boolean
  /** Issue or pull request it is about; none for a date or an article. */
  target?: AutomationTarget
  /** The pull request, when the target is one. */
  pr?: { branch: string; base: string; headSha: string }
  /** Comment to acknowledge. */
  commentId?: string
}

export const targetKey = (target: AutomationTarget | undefined) =>
  target && `${target.kind}:${target.number}`
