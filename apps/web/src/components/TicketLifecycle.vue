<script setup lang="ts">
import {
  AGENT_LABELS,
  columnAgent,
  findColumn,
  type AgentKind,
  type AgentMode,
  type AgentRole,
  type AgentRun,
  type ColumnId,
  type Effort,
  type Project,
  type Review,
  type Ticket,
  type TicketForgeStatus,
  type TransitionBody,
} from '@kanbrigade/shared'
import { computed, nextTick, onScopeDispose, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import {
  ciFixInstructions,
  profileOf,
  columnTitle,
  defaultEffort,
  defaultEffortText,
  defaultModelText,
  effortLabel,
  failedChecks,
  modeLabel,
  roleLabel,
  roleName,
} from '@/lib/labels'
import { blockingRemarks, columnIndex, lifecycle, remarkLine } from '@/lib/lifecycle'
import { useHarnessesStore } from '@/stores/harnesses'
import { useRunsStore } from '@/stores/runs'
import { useSettingsStore } from '@/stores/settings'
import AppIcon from './AppIcon.vue'
import EffortSelect from './EffortSelect.vue'

/**
 * The ticket's steps, the columns of the project's workflow: the single place to move a ticket
 * and launch its agents. A step with an agent opens the launch panel; the button suggests the
 * next step.
 */
const props = defineProps<{
  project: Project
  ticket: Ticket
  /** The ticket's runs, latest first. */
  runs: AgentRun[]
  review?: Review
  forge?: TicketForgeStatus
}>()

const { t } = useI18n()
const router = useRouter()
const runsStore = useRunsStore()
const harnesses = useHarnessesStore()
const settings = useSettingsStore()

const workflow = computed(() => props.project.workflow)
const title = (id: ColumnId) => columnTitle(id, workflow.value)
const agentOf = (id: ColumnId) => columnAgent(workflow.value, id)

const state = computed(() =>
  lifecycle({
    workflow: workflow.value,
    status: props.ticket.status,
    runs: props.runs,
    review: props.review,
    forge: props.forge,
  }),
)
const current = computed(() => columnIndex(workflow.value, props.ticket.status))
const nextMove = computed(() => (state.value.next?.kind === 'move' ? state.value.next : undefined))

const steps = computed(() =>
  workflow.value.columns.map((column, index) => {
    const isCurrent = index === current.value
    const run = isCurrent ? state.value.stepRun : undefined
    const role = column.agent
    let sub: string
    if (run) sub = t(`lifecycle.run.${run}`)
    else if (role) sub = harnessLabel(role)
    else sub = isCurrent ? t('lifecycle.current') : t('lifecycle.manual')
    return {
      id: column.id,
      title: title(column.id),
      phase: index < current.value ? 'past' : isCurrent ? 'current' : 'upcoming',
      run,
      sub,
      next: !isCurrent && nextMove.value?.to === column.id,
      hint: stepHint(column.id),
      disabled: isCurrent && !role,
    }
  }),
)

/** Harness of a profile in the project; the profile's own, before the project names one. */
function harnessLabel(role: AgentRole): string {
  const harness = props.project.defaultAgents[role] ?? profileOf(role)?.harness
  return harness ? AGENT_LABELS[harness] : roleLabel(role)
}

function stepHint(to: ColumnId): string {
  const role = agentOf(to)
  const column = title(to)
  if (!role) return t('lifecycle.moveTo', { column })
  if (to === props.ticket.status) return t('lifecycle.relaunch', { role: roleName(role) })
  return t('lifecycle.moveAndLaunch', { column, role: roleName(role) })
}

const message = computed(() => {
  const { state: key, active } = state.value
  const role = roleName(active?.role ?? agentOf(props.ticket.status) ?? '')
  if (key === 'blocking') {
    const n = blockingRemarks(props.review).length
    return t('lifecycle.state.blocking', { n }, n)
  }
  if (key === 'ciFailed') {
    const failed = props.forge ? failedChecks(props.forge) : []
    return t('lifecycle.state.ciFailed', {
      number: props.forge?.number,
      failed: failed.length ? ` (${failed.join(', ')})` : '',
    })
  }
  return t(`lifecycle.state.${key}`, { role, column: title(props.ticket.status) })
})

/** Error of the agent that stopped, under the sentence. */
const failure = computed(() => (state.value.state === 'failed' ? props.runs[0]?.result : undefined))

const primaryLabel = computed(() => {
  const next = state.value.next
  if (!next) return ''
  if (next.kind !== 'move') return t(`lifecycle.action.${next.kind}`)
  const role = agentOf(next.to)
  return t(`lifecycle.action.${next.label}`, {
    column: title(next.to),
    role: role ? roleName(role) : '',
  })
})

// ── Transition panel ────────────────────────────────────────────────────

const target = ref<ColumnId>()
const agent = ref<AgentKind>('claude')
const model = ref('')
const effort = ref<Effort>('')
const mode = ref<AgentMode>('async')
const instructions = ref('')
const moveOnly = ref(false)
const showOptions = ref(false)
const busy = ref(false)
const error = ref<string>()
/** Last move without agent, which the user can undo. */
const moved = ref<{ from: ColumnId; to: ColumnId }>()
const instructionsInput = useTemplateRef<HTMLTextAreaElement>('instructionsInput')
let movedTimer: ReturnType<typeof setTimeout> | undefined
onScopeDispose(() => clearTimeout(movedTimer))

const targetRole = computed(() => (target.value ? agentOf(target.value) : undefined))
const relaunch = computed(() => target.value === props.ticket.status)

/** Same rule as the server: the project step's model, then the application's, then the harness's. */
const defaultLabel = computed(() => {
  const role = targetRole.value
  const forRole =
    role && props.project.defaultAgents[role] === agent.value ? props.project.models[role] : ''
  const profile = role ? profileOf(role) : undefined
  const forProfile =
    profile?.model && (profile.harness ?? agent.value) === agent.value ? profile.model : ''
  return defaultModelText(
    t('common.default'),
    forRole || forProfile || settings.globalModel(agent.value),
    (value) => settings.modelLabel(agent.value, value),
  )
})

const defaultEffortLabel = computed(() =>
  defaultEffortText(
    t('common.default'),
    defaultEffort(agent.value, targetRole.value, props.project),
  ),
)

const optionsSummary = computed(() =>
  [
    AGENT_LABELS[agent.value],
    model.value ? settings.modelLabel(agent.value, model.value) : defaultLabel.value,
    ...(effort.value ? [effortLabel(effort.value)] : []),
    modeLabel(mode.value),
  ].join(' · '),
)

const panelTitle = computed(() => {
  const to = target.value
  const role = targetRole.value
  if (!to) return ''
  const column = title(to)
  if (!role || moveOnly.value) return t('lifecycle.moveTo', { column })
  if (relaunch.value) return t('lifecycle.relaunch', { role: roleName(role) })
  return t('lifecycle.moveAndLaunch', { column, role: roleName(role) })
})

const submitLabel = computed(() => {
  const to = target.value
  const role = targetRole.value
  if (!to) return ''
  if (!role || moveOnly.value) return t('lifecycle.moveTo', { column: title(to) })
  if (findColumn(workflow.value, props.ticket.status)?.onBlocking === to) {
    return t('lifecycle.action.sendBack', { column: title(to) })
  }
  return t(`lifecycle.action.${relaunch.value ? 'restart' : 'start'}`, { role: roleName(role) })
})

/** The running agent the transition will stop. */
const stops = computed(() => {
  const active = state.value.active
  if (!active || !target.value) return undefined
  if (target.value === props.ticket.status && (!targetRole.value || moveOnly.value))
    return undefined
  return t('lifecycle.stopsRun', { role: roleName(active.role) })
})

function prefill(kind: 'review' | 'ci' | undefined): string {
  if (kind === 'ci') return props.forge ? ciFixInstructions(props.forge) : ''
  if (kind === 'review') return blockingRemarks(props.review).map(remarkLine).join('\n')
  return ''
}

function open(to: ColumnId, text = '') {
  const role = agentOf(to)
  target.value = to
  error.value = undefined
  moveOnly.value = false
  showOptions.value = false
  instructions.value = text
  if (role) resetAgent(role)
  void settings.ensure().catch(() => undefined)
  void settings.loadModels()
  void harnesses.ensure().catch(() => undefined)
}

function resetAgent(role: AgentRole) {
  agent.value =
    props.project.defaultAgents[role] ?? profileOf(role)?.harness ?? harnesses.ready[0] ?? 'claude'
  model.value = ''
  effort.value = ''
  mode.value = 'async'
}

/** Another harness has its own models and effort levels: reset both. */
function onAgentChange() {
  model.value = ''
  effort.value = ''
}

/** A step of the bar: steps with an agent, or that stop one, go through the panel. */
function choose(to: ColumnId) {
  const role = agentOf(to)
  if (role || state.value.active) {
    open(to, nextMove.value?.to === to ? prefill(nextMove.value.prefill) : '')
  } else {
    void move(to)
  }
}

function primary() {
  const next = state.value.next
  if (!next) return
  if (next.kind === 'move') choose(next.to)
  else if (state.value.active) {
    void router.push({ name: 'run', params: { runId: state.value.active.id } })
  }
}

async function transition(body: TransitionBody) {
  busy.value = true
  error.value = undefined
  try {
    return await runsStore.transition(props.project.id, props.ticket.id, body)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

/** Moves the ticket to a column without agent, with a way back. */
async function move(to: ColumnId) {
  const from = props.ticket.status
  if (!(await transition({ to }))) return
  clearTimeout(movedTimer)
  moved.value = { from, to }
  movedTimer = setTimeout(() => (moved.value = undefined), 10_000)
}

async function undo() {
  const last = moved.value
  moved.value = undefined
  if (last) await transition({ to: last.from, run: false })
}

async function submit() {
  const to = target.value
  if (!to) return
  const launch = Boolean(targetRole.value) && !moveOnly.value
  const result = await transition({
    to,
    run: launch
      ? {
          agent: agent.value,
          model: model.value || undefined,
          effort: effort.value || undefined,
          mode: mode.value,
          instructions: instructions.value.trim() || undefined,
        }
      : targetRole.value
        ? false
        : undefined,
  })
  if (!result) return
  target.value = undefined
  moved.value = undefined
  // The terminal of a synchronous run is on its page.
  if (result.run?.mode === 'sync') {
    await router.push({ name: 'run', params: { runId: result.run.id } })
  }
}

async function stop() {
  const active = state.value.active
  if (!active) return
  error.value = undefined
  try {
    await runsStore.cancel(active.id)
  } catch (e) {
    error.value = (e as Error).message
  }
}

/** A review remark the user picked: added to the instructions of the column it goes back to. */
async function addInstruction(line: string) {
  const back = findColumn(workflow.value, props.ticket.status)?.onBlocking
  if (back && target.value !== back) open(back)
  instructions.value = instructions.value.trim() ? `${instructions.value.trimEnd()}\n${line}` : line
  await nextTick()
  instructionsInput.value?.focus()
}

defineExpose({ addInstruction })
</script>

<template>
  <section class="card lifecycle" :aria-label="$t('lifecycle.label')">
    <ol class="steps">
      <li v-for="(step, index) in steps" :key="step.id" class="step-item">
        <span
          v-if="index > 0"
          class="connector"
          :class="{ reached: index <= current }"
          aria-hidden="true"
        ></span>
        <button
          type="button"
          class="step"
          :class="[step.phase, step.run, { next: step.next, target: target === step.id }]"
          :aria-current="step.phase === 'current' ? 'step' : undefined"
          :disabled="step.disabled"
          :title="step.hint"
          @click="choose(step.id)"
        >
          <span class="step-head">
            <span class="mark" aria-hidden="true">
              <AppIcon v-if="step.phase === 'past'" name="check" :size="12" :stroke-width="3" />
              <AppIcon
                v-else-if="step.run === 'failed'"
                name="close"
                :size="12"
                :stroke-width="3"
              />
            </span>
            <span class="step-title">{{ step.title }}</span>
            <span v-if="step.next" class="next-tag">{{ $t('lifecycle.next') }}</span>
          </span>
          <span class="step-sub">{{ step.sub }}</span>
        </button>
      </li>
    </ol>

    <div class="status">
      <div class="status-text">
        <p>{{ message }}</p>
        <p v-if="failure" class="failure">{{ failure }}</p>
      </div>
      <div class="status-actions">
        <button v-if="state.active" type="button" class="btn btn-danger" @click="stop">
          <AppIcon name="stop" :size="14" :stroke-width="2" />
          {{ $t('lifecycle.stop') }}
        </button>
        <button
          v-if="state.next"
          type="button"
          class="btn btn-primary"
          :disabled="busy"
          @click="primary"
        >
          {{ primaryLabel }}
          <AppIcon name="chevron-right" :size="16" :stroke-width="2.2" />
        </button>
      </div>
    </div>

    <p v-if="moved" class="moved" role="status">
      {{ $t('lifecycle.moved', { column: title(moved.to) }) }}
      <button type="button" class="link-btn" :disabled="busy" @click="undo">
        {{ $t('lifecycle.undo') }}
      </button>
    </p>

    <form v-if="target" class="transition" @submit.prevent="submit">
      <div class="transition-head">
        <h2>{{ panelTitle }}</h2>
        <span class="mono path">
          {{ relaunch ? `${title(target)} ↻` : `${title(ticket.status)} → ${title(target)}` }}
        </span>
      </div>
      <p v-if="stops" class="warning" role="alert">{{ stops }}</p>
      <template v-if="targetRole && !moveOnly">
        <div class="summary">
          <span>{{ optionsSummary }}</span>
          <button
            type="button"
            class="link-btn"
            :aria-expanded="showOptions"
            @click="showOptions = !showOptions"
          >
            {{ showOptions ? $t('lifecycle.hideOptions') : $t('common.edit') }}
          </button>
        </div>
        <div v-if="showOptions" class="options">
          <div class="field">
            <label for="lc-agent">{{ $t('models.agent') }}</label>
            <select id="lc-agent" v-model="agent" class="input" @change="onAgentChange">
              <option v-for="id in harnesses.options(agent)" :key="id" :value="id">
                {{ AGENT_LABELS[id]
                }}{{ harnesses.ready.includes(id) ? '' : ` (${$t('models.notInstalled')})` }}
              </option>
            </select>
          </div>
          <div class="field">
            <label for="lc-model">{{ $t('models.model') }}</label>
            <!-- Free input when the harness could not give its list. -->
            <input
              v-if="settings.models && !settings.hasModels(agent)"
              id="lc-model"
              v-model.trim="model"
              class="input mono"
              :placeholder="defaultLabel"
            />
            <select v-else id="lc-model" v-model="model" class="input">
              <option value="">{{ defaultLabel }}</option>
              <option
                v-for="option in settings.modelOptions(agent, model)"
                :key="option.value"
                :value="option.value"
                :title="option.description"
              >
                {{ option.label }}
              </option>
            </select>
          </div>
          <div class="field">
            <label for="lc-effort">{{ $t('models.effort') }}</label>
            <EffortSelect
              id="lc-effort"
              v-model="effort"
              :agent="agent"
              :default-label="defaultEffortLabel"
            />
          </div>
          <div class="field">
            <label for="lc-mode">{{ $t('startRun.mode') }}</label>
            <select id="lc-mode" v-model="mode" class="input">
              <option value="async">{{ $t('startRun.async') }}</option>
              <option value="sync">{{ $t('startRun.sync') }}</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label for="lc-instructions">{{ $t('startRun.instructions') }}</label>
          <textarea
            id="lc-instructions"
            ref="instructionsInput"
            v-model="instructions"
            class="input"
            rows="4"
          ></textarea>
        </div>
      </template>
      <label v-if="targetRole && !relaunch" class="check">
        <input v-model="moveOnly" type="checkbox" />
        {{ $t('lifecycle.moveOnly') }}
      </label>
      <div class="transition-actions">
        <button type="button" class="btn btn-ghost" @click="target = undefined">
          {{ $t('common.cancel') }}
        </button>
        <button type="submit" class="btn btn-primary" :disabled="busy" :aria-busy="busy">
          {{ submitLabel }}
        </button>
      </div>
    </form>

    <p v-if="error" class="error-text lifecycle-error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.lifecycle {
  overflow: hidden;
}
.steps {
  list-style: none;
  margin: 0;
  padding: 12px;
  display: flex;
  align-items: stretch;
  overflow-x: auto;
}
.step-item {
  flex: 1 1 0;
  min-width: 112px;
  display: flex;
  align-items: center;
}
.connector {
  flex: 0 0 12px;
  height: 2px;
  background: var(--border);
}
.connector.reached {
  background: var(--ok);
}
.step {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 8px 10px;
  border: 2px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--muted);
  text-align: left;
}
.step:not(:disabled):hover {
  background: var(--surface-subtle);
}
/* The current step without agent: nothing to do there, but it reads as the current one. */
.step:disabled {
  cursor: default;
  opacity: 1;
}
.step-head {
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
}
.mark {
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  box-sizing: border-box;
  border: 2px solid var(--status-backlog);
  border-radius: 10px;
  background: var(--surface);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--on-accent);
}
.step-title {
  font-size: 14px;
  font-weight: 600;
}
.step-sub {
  max-width: 100%;
  font-size: 12px;
  color: var(--subtle);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.next-tag {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 11px;
  font-weight: 600;
}
.step.past {
  color: var(--text-secondary);
}
.step.past .mark {
  border-color: var(--ok);
  background: var(--ok);
}
.step.next {
  border-style: dashed;
  border-color: var(--accent);
  color: var(--text);
}
.step.next .mark {
  border-color: var(--accent);
}
.step.current {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--text);
}
.step.current .step-title {
  font-weight: 700;
}
.step.current .mark {
  border-color: var(--accent);
}
.step.current .mark::after {
  content: '';
  width: 8px;
  height: 8px;
  border-radius: 4px;
  background: var(--accent);
}
.step.current.succeeded {
  border-color: var(--ok);
  background: var(--ok-soft);
}
.step.current.succeeded .mark {
  border-color: var(--ok);
}
.step.current.succeeded .mark::after {
  background: var(--ok);
}
.step.current.succeeded .step-sub {
  color: var(--ok-text);
}
.step.current.question {
  border-color: var(--warn);
  background: var(--warn-soft);
}
.step.current.question .mark {
  border-color: var(--warn);
}
.step.current.question .mark::after {
  background: var(--warn);
}
.step.current.question .step-sub {
  color: var(--warn-text);
}
.step.current.failed {
  border-color: var(--danger);
  background: var(--danger-soft);
}
.step.current.failed .mark {
  border-color: var(--danger);
  background: var(--danger);
}
.step.current.failed .mark::after {
  content: none;
}
.step.current.failed .step-sub {
  color: var(--danger);
}
.step.current.running .mark::after {
  animation: pulse 1.4s ease-in-out infinite;
}
.step.target {
  border-style: solid;
  border-color: var(--accent);
}
@keyframes pulse {
  50% {
    opacity: 0.3;
  }
}
@media (prefers-reduced-motion: reduce) {
  .step.current.running .mark::after {
    animation: none;
  }
}
.status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 16px;
  padding: 12px 16px;
  border-top: 1px solid var(--border-soft);
  background: var(--surface-muted);
}
.status-text {
  flex: 1 1 320px;
  min-width: 0;
}
.status-text p {
  margin: 0;
  font-size: 14px;
  line-height: 1.45;
  color: var(--text-secondary);
}
.status-text .failure {
  margin-top: 4px;
  font-size: 13px;
  color: var(--danger);
  overflow-wrap: anywhere;
}
.status-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.moved {
  margin: 0;
  padding: 8px 16px;
  border-top: 1px solid var(--border-soft);
  font-size: 13px;
  color: var(--muted);
}
.link-btn {
  border: 0;
  padding: 0 4px;
  background: none;
  color: var(--accent);
  font-size: 13px;
  font-weight: 500;
}
.transition {
  padding: 16px;
  border-top: 1px solid var(--border-soft);
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.transition-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.transition-head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}
.path {
  padding: 3px 8px;
  border-radius: 6px;
  background: var(--chip);
  color: var(--muted);
  font-size: 12px;
}
.warning {
  margin: 0;
  padding: 8px 12px;
  border-radius: var(--radius);
  background: var(--warn-soft);
  color: var(--warn-text);
  font-size: 13px;
}
.summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  color: var(--muted);
}
.options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 12px;
}
.transition-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
.lifecycle-error {
  margin: 0;
  padding: 0 16px 12px;
}
@media (max-width: 720px) {
  .steps {
    padding: 8px;
  }
  .step-item {
    min-width: 0;
  }
  .connector {
    flex-basis: 4px;
  }
  .step {
    align-items: center;
    padding: 6px 2px;
  }
  .step-head {
    flex-direction: column;
    gap: 4px;
  }
  .step-title {
    font-size: 12px;
  }
  .step-sub,
  .next-tag {
    display: none;
  }
  .status-actions,
  .status-actions .btn {
    flex: 1 1 auto;
  }
}
</style>
