import type { Apk, DevApk, Ticket, TicketForgeStatus } from '@kanbrigade/shared'

/** APK à tester et sa provenance : la CI de la PR, ou l'agent dev dans le worktree. */
export interface TestApk {
  apk: Apk
  source: 'ci' | 'dev'
}

/**
 * APK à tester d'un ticket : celui de la CI tant que la PR est ouverte, celui de l'agent dev
 * tant que le ticket n'est pas terminé ; le plus récent des deux.
 */
export function testApk(
  ticket: Pick<Ticket, 'status'>,
  forge?: TicketForgeStatus,
  dev?: DevApk,
): TestApk | undefined {
  const ci = forge?.state === 'open' ? forge.apk : undefined
  const local = ticket.status !== 'done' ? dev : undefined
  if (ci && (!local || ci.readyAt >= local.readyAt)) return { apk: ci, source: 'ci' }
  return local && { apk: local, source: 'dev' }
}
