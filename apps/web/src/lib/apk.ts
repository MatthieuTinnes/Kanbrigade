import type { Apk, DevApk, TicketForgeStatus } from '@kanbrigade/shared'

/** APK à tester et sa provenance : la CI de la PR, ou l'agent dev dans le worktree. */
export interface TestApk {
  apk: Apk
  source: 'ci' | 'dev'
}

/**
 * Dernier APK d'un ticket, quel que soit son état (même terminé ou sa PR fusionnée) : le plus
 * récent de la CI et de l'agent dev.
 */
export function latestApk(forge?: TicketForgeStatus, dev?: DevApk): TestApk | undefined {
  const ci = forge?.apk
  if (ci && (!dev || ci.readyAt >= dev.readyAt)) return { apk: ci, source: 'ci' }
  return dev && { apk: dev, source: 'dev' }
}
