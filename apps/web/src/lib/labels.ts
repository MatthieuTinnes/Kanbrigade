import {
  ACTIVE_RUN_STATUSES,
  type AgentRun,
  type AgentRunStatus,
  type CiCheckState,
  type Harness,
  type HarnessStatus,
  type PreviewStatus,
  type PreviewType,
  type TicketForgeStatus,
  type TicketStoreKind,
} from '@kanbrigade/shared'

export const RUN_STATUS_LABELS: Record<AgentRunStatus, string> = {
  queued: 'En file',
  running: 'En cours',
  waiting_input: 'Question',
  succeeded: 'Terminée',
  failed: 'Échouée',
  cancelled: 'Arrêtée',
  interrupted: 'Interrompue',
}

export const TICKET_STORE_LABELS: Record<TicketStoreKind, string> = {
  kanbrigade: 'Dans Kanbrigade',
  repo: 'Dans le dépôt (.kanban/)',
}

export const MODE_LABELS = { async: 'asynchrone', sync: 'synchrone' } as const

export function isActive(run: Pick<AgentRun, 'status'>): boolean {
  return ACTIVE_RUN_STATUSES.includes(run.status)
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

export const PR_STATE_LABELS = { open: 'ouverte', merged: 'fusionnée', closed: 'fermée' } as const

/** Classe de pastille d'un job de CI. */
export function ciCheckChip(state: CiCheckState): string {
  return { success: 'chip-ok', failure: 'chip-danger', pending: 'chip-outline', skipped: '' }[state]
}

export const CI_CHECK_MARKS: Record<CiCheckState, string> = {
  success: '✓',
  failure: '×',
  pending: '…',
  skipped: '–',
}

export function failedChecks(status: Pick<TicketForgeStatus, 'checks'>): string[] {
  return status.checks.filter((c) => c.state === 'failure').map((c) => c.name)
}

/** Consigne pour renvoyer à l'agent dev une PR dont la CI échoue. */
export function ciFixInstructions(status: TicketForgeStatus): string {
  const failed = failedChecks(status)
  return (
    `La CI échoue sur la PR #${status.number}${failed.length ? ` (${failed.join(', ')})` : ''}. ` +
    'Lis les journaux des jobs en échec (gh run view --log-failed, ou glab ci view), ' +
    'corrige, puis pousse sur la même branche.'
  )
}

/** « 12,4 Mo ». */
export function fileSize(bytes: number): string {
  const mb = bytes / 1024 / 1024
  return mb >= 1
    ? `${mb.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`
    : `${Math.ceil(bytes / 1024)} Ko`
}

export const PREVIEW_STATUS_LABELS: Record<PreviewStatus, string> = {
  installing: 'Installation',
  starting: 'Démarrage',
  running: 'En ligne',
  stopped: 'Arrêtée',
  error: 'En échec',
}

export const PREVIEW_STATUS_CHIPS: Record<PreviewStatus, string> = {
  installing: 'chip-info',
  starting: 'chip-info',
  running: 'chip-ok',
  stopped: 'chip-outline',
  error: 'chip-danger',
}

export const PREVIEW_TYPE_LABELS: Record<PreviewType, string> = {
  auto: 'Détection automatique',
  static: 'Site statique (HTML, CSS, JS)',
  node: 'Node.js (npm, pnpm, yarn, bun)',
  python: 'Python (Django, Flask, FastAPI)',
  php: 'PHP',
  command: 'Autre (commande à préciser)',
}

export const HARNESS_STATUS_LABELS: Record<HarnessStatus, string> = {
  absent: 'Non installé',
  installing: 'Installation…',
  ready: 'Installé',
  error: 'Échec de l’installation',
}

export const HARNESS_STATUS_CHIPS: Record<HarnessStatus, string> = {
  absent: 'chip-outline',
  installing: 'chip-info',
  ready: 'chip-ok',
  error: 'chip-danger',
}

/** « v1.0.102 · 189 Mo », ou la version qu'installera Kanbrigade. */
export function harnessDetails(harness: Harness): string {
  if (harness.status !== 'ready') return `v${harness.targetVersion}`
  const size = harness.sizeBytes ? ` · ${Math.round(harness.sizeBytes / 1e6)} Mo` : ''
  return `v${harness.version}${size}`
}

/** Une version plus récente est pilotable par cette version de Kanbrigade. */
export function harnessUpdatable(harness: Harness): boolean {
  return harness.status === 'ready' && harness.version !== harness.targetVersion
}
