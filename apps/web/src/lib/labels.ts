import {
  ACTIVE_RUN_STATUSES,
  BUILTIN_PROFILES,
  effortFor,
  findColumn,
  findProfile,
  isBuiltinProfile,
  profileName,
  type AgentMode,
  type AgentProfile,
  type AgentRole,
  type AgentRun,
  type AgentRunStatus,
  type CiCheckState,
  type Column,
  type ColumnId,
  type CommitFormat,
  type DevToolId,
  type Effort,
  type EffortLevel,
  type Harness,
  type HarnessId,
  type HarnessStatus,
  type Project,
  type PreviewStatus,
  type PreviewType,
  type RunSubject,
  type TicketForgeStatus,
  type TicketStoreKind,
  type Workflow,
} from '@kanbrigade/shared'
import { currentLocale, i18n, t } from '@/i18n'
import { useSettingsStore } from '@/stores/settings'

/** What a run works on, short: "#12", "PR #31", or that an automation launched it alone. */
export function subjectRef(subject: RunSubject): string {
  if (subject.kind === 'ticket') return `#${subject.ticketId}`
  return subject.kind === 'pr' ? `PR #${subject.number}` : t('automations.projectRun')
}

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

/** Agent profile of the library (the built-in ones until the settings are loaded). */
export function profileOf(role: AgentRole): AgentProfile | undefined {
  const library = useSettingsStore().settings?.agentProfiles ?? BUILTIN_PROFILES
  return findProfile(library, role)
}

/**
 * Effort a run of the profile on this harness takes when none is picked, as the server resolves
 * it: the project's (if it targets this harness), the profile's (same), then the application's.
 */
export function defaultEffort(
  agent: HarnessId,
  role: AgentRole | undefined,
  project?: Pick<Project, 'defaultAgents' | 'efforts'>,
): Effort {
  const profile = role ? profileOf(role) : undefined
  const forProject = role && project?.defaultAgents[role] === agent ? project.efforts[role] : ''
  const forProfile = (profile?.harness ?? agent) === agent ? profile?.effort : ''
  const forApp = useSettingsStore().settings?.harnessEfforts[agent]
  return effortFor(agent, forProject) || effortFor(agent, forProfile) || effortFor(agent, forApp)
}

/** Name of an agent profile, in the interface's language for the built-in ones. */
export const profileLabel = (profile: AgentProfile) => profileName(profile, currentLocale())

/** Name of an agent profile: "Spec", "Security audit"; the id of a profile deleted since. */
export function roleLabel(role: AgentRole): string {
  const profile = profileOf(role)
  return profile ? profileLabel(profile) : role
}

/** The profile inside a sentence: "the spec agent", "the security audit agent". */
export function roleName(role: AgentRole): string {
  const profile = profileOf(role)
  const builtin = BUILTIN_PROFILES.find((p) => p.id === role)
  if (isBuiltinProfile(role) && (!profile || profile.name === builtin?.name)) {
    return t(`rolesLower.${role}`)
  }
  return roleLabel(role)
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

/** "Low", "Extra high"… */
export function effortLabel(level: EffortLevel): string {
  return t(`efforts.${level}`)
}

/** A run's effort: its label; empty or absent: the model's default. */
export function effortText(effort: string | undefined): string {
  return effort ? t(`efforts.${effort}`) : t('models.modelDefault')
}

/** Empty option of an effort select, with the effort it resolves to: "Default · High". */
export function defaultEffortText(prefix: string, resolved: Effort | undefined): string {
  return `${prefix} · ${resolved ? effortLabel(resolved) : t('models.modelDefault')}`
}

/**
 * Title of a column: its own in the workflow, else the translation of its id (the columns
 * Kanbrigade proposes), else the id.
 */
export function columnTitle(id: ColumnId, workflow?: Workflow): string {
  return columnLabel(workflow && findColumn(workflow, id), id)
}

export function columnLabel(column: Pick<Column, 'title'> | undefined, id: ColumnId): string {
  const own = column?.title.trim()
  if (own) return own
  return i18n.global.te(`columns.${id}`) ? t(`columns.${id}`) : id
}

export function commitFormatLabel(format: CommitFormat): string {
  return t(`commitFormat.${format}`)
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
  const size = harness.sizeBytes ? ` · ${formatSize(harness.sizeBytes)}` : ''
  return `v${harness.version}${size}`
}

/** `850 MB`, `2.4 GB`. */
export function formatSize(bytes: number): string {
  if (bytes >= 1e9) return t('format.gigabytes', { n: (bytes / 1e9).toFixed(1) })
  return t('format.megabytes', { n: Math.round(bytes / 1e6) })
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
