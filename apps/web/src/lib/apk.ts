import type { Apk, DevApk, TicketForgeStatus } from '@kanbrigade/shared'

/** APK to test and where it comes from: the PR's CI, or the dev agent in the worktree. */
export interface TestApk {
  apk: Apk
  source: 'ci' | 'dev'
}

/**
 * Latest APK of a ticket, whatever its state (even done or with its PR merged): the most
 * recent from the CI and the dev agent.
 */
export function latestApk(forge?: TicketForgeStatus, dev?: DevApk): TestApk | undefined {
  const ci = forge?.apk
  if (ci && (!dev || ci.readyAt >= dev.readyAt)) return { apk: ci, source: 'ci' }
  return dev && { apk: dev, source: 'dev' }
}
