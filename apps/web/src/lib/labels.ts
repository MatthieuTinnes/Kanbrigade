import type { AgentRun, AgentRunStatus } from '@kanbrigade/shared'

export const RUN_STATUS_LABELS: Record<AgentRunStatus, string> = {
  queued: 'En file',
  running: 'En cours',
  waiting_input: 'Question',
  succeeded: 'Terminée',
  failed: 'Échouée',
  cancelled: 'Arrêtée',
  interrupted: 'Interrompue',
}

export const MODE_LABELS = { async: 'asynchrone', sync: 'synchrone' } as const

export function isActive(run: Pick<AgentRun, 'status'>): boolean {
  return run.status === 'queued' || run.status === 'running' || run.status === 'waiting_input'
}

/** Classe de pastille associée au statut d'une exécution. */
export function runStatusChip(status: AgentRunStatus): string {
  switch (status) {
    case 'running':
    case 'succeeded':
      return 'chip-ok'
    case 'waiting_input':
    case 'queued':
      return 'chip-info'
    case 'failed':
    case 'interrupted':
      return 'chip-danger'
    default:
      return ''
  }
}
