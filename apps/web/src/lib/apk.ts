import type { Apk, DevApk, Ticket, TicketForgeStatus } from '@kanbrigade/shared'

/** APK à tester et sa provenance : la CI de la PR, ou l'agent dev dans le worktree. */
export interface TestApk {
  apk: Apk
  source: 'ci' | 'dev'
}

/** Dernier APK d'un ticket, quel que soit son état : le plus récent de la CI et de l'agent dev. */
export function latestApk(forge?: TicketForgeStatus, dev?: DevApk): TestApk | undefined {
  const ci = forge?.apk
  if (ci && (!dev || ci.readyAt >= dev.readyAt)) return { apk: ci, source: 'ci' }
  return dev && { apk: dev, source: 'dev' }
}

/**
 * APK encore à tester d'un ticket (cartes du tableau) : celui de la CI tant que la PR est
 * ouverte, celui de l'agent dev tant que le ticket n'est pas terminé ; le plus récent des deux.
 */
export function testApk(
  ticket: Pick<Ticket, 'status'>,
  forge?: TicketForgeStatus,
  dev?: DevApk,
): TestApk | undefined {
  return latestApk(
    forge?.state === 'open' ? forge : undefined,
    ticket.status !== 'done' ? dev : undefined,
  )
}
