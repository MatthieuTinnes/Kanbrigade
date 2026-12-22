import type { ErrorCode, ErrorInfo, MergeAction, PullRequestState } from '@kanbrigade/shared'

/** Everything the decision to merge a pull request depends on. */
export interface MergeSituation {
  action: Pick<MergeAction, 'approval' | 'requireReview'>
  /** Commit the event was about: no other one is merged. */
  expectedSha: string
  pr: {
    state: PullRequestState
    draft: boolean
    sameRepo: boolean
    headSha: string
    conflicts?: boolean
  }
  /** The CI passed on the latest commit. */
  ciPassed: boolean
  /** An agent works on the pull request, or is about to. */
  working?: 'review' | 'agent'
  /** Latest review by Kanbrigade, and the commit it read. */
  review?: { blocking: boolean; sha?: string }
  /** Someone the project trusts vouches for the event. */
  trusted: boolean
  /** Holds a commit of Kanbrigade, or was opened by it. */
  modified: boolean
  approved: boolean
}

export type MergeDecision =
  { do: 'merge' } | { do: 'ask' } | { do: 'wait' | 'abandon'; reason?: ErrorInfo }

/**
 * What to do with a pull request to merge. Waits for a review; gives up when any other condition
 * is missing. The same rules hold before asking for the user's approval, while waiting for it,
 * and once it is given.
 */
export function decideMerge(situation: MergeSituation): MergeDecision {
  const { action, pr, review } = situation
  const because = (what: 'wait' | 'abandon', code: ErrorCode): MergeDecision => ({
    do: what,
    reason: { code },
  })
  if (pr.state !== 'open') return because('abandon', 'automationPrClosed')
  if (!pr.sameRepo) return because('abandon', 'automationPrFork')
  if (pr.headSha !== situation.expectedSha) return because('abandon', 'automationNewCommit')
  if (pr.draft) return because('abandon', 'automationPrDraft')
  if (pr.conflicts) return because('abandon', 'automationPrConflict')
  if (!situation.ciPassed) return because('abandon', 'automationCiNotPassed')
  if (situation.working) {
    const reviewing = situation.working === 'review'
    return because('wait', reviewing ? 'automationReviewRunning' : 'automationAgentBusy')
  }
  if (review?.blocking) return because('abandon', 'automationReviewBlocks')
  if (action.requireReview && review?.sha !== pr.headSha) {
    return because('wait', 'automationAwaitsReview')
  }
  const needsApproval =
    !situation.trusted ||
    action.approval === 'always' ||
    (action.approval === 'modified' && situation.modified)
  if (needsApproval && !situation.approved) return { do: 'ask' }
  // GitHub works out the conflicts in the background: the next look knows.
  return pr.conflicts === undefined
    ? because('wait', 'automationConflictsUnknown')
    : { do: 'merge' }
}
