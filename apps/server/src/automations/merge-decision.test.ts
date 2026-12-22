import { expect, it } from 'vitest'
import { decideMerge, type MergeSituation } from './merge-decision.js'

const ready: MergeSituation = {
  action: { approval: 'never', requireReview: false },
  expectedSha: 'a',
  pr: { state: 'open', draft: false, sameRepo: true, headSha: 'a', conflicts: false },
  ciPassed: true,
  trusted: true,
  modified: false,
  approved: false,
}
const decide = (patch: Partial<MergeSituation>) => {
  const decision = decideMerge({ ...ready, ...patch })
  return 'reason' in decision && decision.reason
    ? `${decision.do}: ${decision.reason.code}`
    : decision.do
}
const pr = (patch: Partial<MergeSituation['pr']>) => ({ pr: { ...ready.pr, ...patch } })

it('merges once every condition holds', () => {
  expect(decide({})).toBe('merge')
})

it.each<[Partial<MergeSituation>, string]>([
  [pr({ state: 'closed' }), 'abandon: automationPrClosed'],
  [pr({ sameRepo: false }), 'abandon: automationPrFork'],
  [pr({ headSha: 'b' }), 'abandon: automationNewCommit'],
  [pr({ draft: true }), 'abandon: automationPrDraft'],
  [pr({ conflicts: true }), 'abandon: automationPrConflict'],
  [pr({ conflicts: undefined }), 'wait: automationConflictsUnknown'],
  [{ ciPassed: false }, 'abandon: automationCiNotPassed'],
  [{ working: 'review' }, 'wait: automationReviewRunning'],
  [{ working: 'agent' }, 'wait: automationAgentBusy'],
  [{ review: { blocking: true, sha: 'a' } }, 'abandon: automationReviewBlocks'],
])('does not merge with %j', (patch, expected) => {
  expect(decide(patch)).toBe(expected)
  // Nor when the user approved: the same conditions hold.
  expect(decide({ ...patch, approved: true })).toBe(expected)
})

it('waits for a review of the latest commit when the automation requires one', () => {
  const action = { approval: 'never', requireReview: true } as const
  expect(decide({ action })).toBe('wait: automationAwaitsReview')
  expect(decide({ action, review: { blocking: false, sha: 'old' } })).toBe(
    'wait: automationAwaitsReview',
  )
  expect(decide({ action, review: { blocking: false, sha: 'a' } })).toBe('merge')
})

it('asks for the approval the automation wants, and always for an outside event', () => {
  const approval = (value: 'always' | 'modified' | 'never') => ({
    action: { approval: value, requireReview: false },
  })
  expect(decide(approval('always'))).toBe('ask')
  expect(decide({ ...approval('always'), approved: true })).toBe('merge')
  expect(decide(approval('modified'))).toBe('merge')
  expect(decide({ ...approval('modified'), modified: true })).toBe('ask')
  expect(decide({ ...approval('never'), modified: true })).toBe('merge')
  expect(decide({ ...approval('never'), trusted: false })).toBe('ask')
})
