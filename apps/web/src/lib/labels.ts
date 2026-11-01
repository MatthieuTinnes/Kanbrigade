import {
  ACTIVE_RUN_STATUSES,
  type AgentMode,
  type AgentRole,
  type AgentRun,
  type AgentRunStatus,
  type CiCheckState,
  type CiState,
  type ColumnId,
  type CommitFormat,
  type DevToolId,
  type Harness,
  type HarnessId,
  type HarnessStatus,
  type PreviewStatus,
  type PreviewType,
  type TicketForgeStatus,
  type TicketStoreKind,
} from '@kanbrigade/shared'
import { t } from '@/i18n'

/** "Running", "Succeeded"… */
export function runStatusLabel(status: AgentRunStatus): string {
  return t(`runStatus.${status}`)
}

export function ticketStoreLabel(kind: TicketStoreKind): string {
  return t(`ticketStore.${kind}`)
}

/** "asynchronous" / "synchronous". */
export function modeLabel(mode: AgentMode): string {
  return t(`mode.${mode}`)
}

/** "Spec", "Dev", "Review". */
export function roleLabel(role: AgentRole): string {
  return t(`roles.${role}`)
}

/** The role inside a sentence: "the spec agent". */
export function roleName(role: AgentRole): string {
  return t(`rolesLower.${role}`)
}

/** A run's model: its catalog label, else the raw value; empty or absent: the harness default. */
export function modelText(
  model: string | undefined,
  label: (value: string) => string = (value) => value,
): string {
  return model ? label(model) : t('models.harnessDefault')
}

/** Empty option of a model select, with the model it resolves to: "Default · Sonnet". */
export function defaultModelText(
  prefix: string,
  resolved: string,
  label: (value: string) => string = (value) => value,
): string {
  return `${prefix} · ${resolved ? label(resolved) : t('models.harness')}`
}

/** Title of a column of the board, translated from its id. */
export function columnTitle(id: ColumnId): string {
  return t(`columns.${id}`)
}

export function commitFormatLabel(format: CommitFormat): string {
  return t(`commitFormat.${format}`)
}

export function ciLabel(state: CiState): string {
  return t(`ci.${state}`)
}

export function isActive(run: Pick<AgentRun, 'status'>): boolean {
  return ACTIVE_RUN_STATUSES.includes(run.status)
}

/** Chip class of a run status. */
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

export function prStateLabel(state: TicketForgeStatus['state']): string {
  return t(`prState.${state}`)
}

/** Chip class of a CI job. */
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

/** Instructions to send back to the dev agent a PR whose CI fails, in the agents' language. */
export function ciFixInstructions(status: TicketForgeStatus): string {
  const failed = failedChecks(status)
  return t('ci.fixInstructions', {
    number: status.number,
    failed: failed.length ? ` (${failed.join(', ')})` : '',
  })
}

export function previewStatusLabel(status: PreviewStatus): string {
  return t(`previewStatus.${status}`)
}

export const PREVIEW_STATUS_CHIPS: Record<PreviewStatus, string> = {
  installing: 'chip-info',
  starting: 'chip-info',
  running: 'chip-ok',
  stopped: 'chip-outline',
  error: 'chip-danger',
}

export function previewTypeLabel(type: PreviewType): string {
  return t(`previewType.${type}`)
}

export function harnessStatusLabel(status: HarnessStatus): string {
  return t(`harnessStatus.${status}`)
}

export const HARNESS_STATUS_CHIPS: Record<HarnessStatus, string> = {
  absent: 'chip-outline',
  installing: 'chip-info',
  ready: 'chip-ok',
  error: 'chip-danger',
}

/** "v1.0.102 · 189 MB", or the version Kanbrigade will install. */
export function harnessDetails(harness: Harness): string {
  if (harness.status !== 'ready') return `v${harness.targetVersion}`
  const size = harness.sizeBytes
    ? ` · ${t('format.megabytes', { n: Math.round(harness.sizeBytes / 1e6) })}`
    : ''
  return `v${harness.version}${size}`
}

/** A newer version can be driven by this version of Kanbrigade. */
export function harnessUpdatable(harness: Harness): boolean {
  return harness.status === 'ready' && harness.version !== harness.targetVersion
}

/** What a harness is, in the interface's language. */
export function harnessDescription(id: HarnessId): string {
  return t(`harnesses.${id}.description`)
}

/** What a harness logs in with. */
export function harnessLoginHint(id: HarnessId): string {
  return t(`harnesses.${id}.login`)
}

export function devToolName(id: DevToolId): string {
  return t(`devToolsCatalog.${id}.name`)
}

export function devToolDescription(id: DevToolId): string {
  return t(`devToolsCatalog.${id}.description`)
}
