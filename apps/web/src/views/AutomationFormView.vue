<script setup lang="ts">
import {
  ACTION_TYPES,
  actionProblem,
  ActionType,
  automationProblem,
  AutomationInput,
  AutomationNotify,
  columnTitle as sharedColumnTitle,
  isTrusted,
  NotifyMoment,
  notifyMoments,
  ticketColumnProblem,
  TicketMode,
  ticketModeProblem,
  triggerProblem,
  triggerRefusal,
  triggerSpec,
  TriggerType,
  type AutomationAction,
  type AutomationField as Field,
  type AutomationPreview,
  type AutomationTrigger,
} from '@kanbrigade/shared'
import { computed, nextTick, reactive, ref, toRaw, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '@/api/client'
import AutomationField from '@/components/AutomationField.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { useAutomationContext } from '@/composables/useAutomationContext'
import { currentLocale } from '@/i18n'
import {
  automationTemplate,
  blankAutomation,
  isTemplateId,
  userTimezone,
} from '@/lib/automation-templates'
import {
  columnNote,
  fittingProfiles,
  optionProblem,
  pushesToBots,
  repair,
  summary,
  targetLabel,
  withAction,
  withTrigger,
} from '@/lib/automations'
import { errorText } from '@/lib/errors'
import { dateTime } from '@/lib/format'
import { useAutomationsStore } from '@/stores/automations'
import { useProjectsStore } from '@/stores/projects'

const props = defineProps<{
  projectId: string
  /** Absent: a new automation. */
  automationId?: string
  /** What fills in a new one: a template, or an automation to duplicate. */
  template?: string
  from?: string
}>()

const router = useRouter()
const projects = useProjectsStore()
const automations = useAutomationsStore()
const project = computed(() => projects.byId(props.projectId))
const ctx = useAutomationContext(() => props.projectId)
const loadError = ref<string>()
/** Project whose data was read for this page: what another page left may lack the login. */
const loadedFor = ref<string>()

watch(
  () => props.projectId,
  async (id) => {
    try {
      await Promise.all([
        automations.loadRules(id),
        automations.loadStatus(id),
        automations.loadSettings(id),
      ])
      loadedFor.value = id
    } catch (e) {
      loadError.value = (e as Error).message
    }
  },
  { immediate: true },
)

const stored = computed(() =>
  props.automationId ? automations.find(props.projectId, props.automationId) : undefined,
)
const rule = ref<AutomationInput>()
/** What the server has, to tell the changes not saved yet. */
const reference = ref('')
/** Filled in already for this page: an event of the server must not undo the typing. */
let filled = ''

watch(
  [ctx, loadedFor, () => automations.rules[props.projectId], () => props.automationId],
  () => {
    const key = `${props.automationId ?? ''}|${props.template ?? ''}|${props.from ?? ''}`
    const rules = automations.rules[props.projectId]
    if (!ctx.value || !rules || loadedFor.value !== props.projectId || filled === key) return
    const source = props.automationId ?? props.from
    const existing = source ? automations.find(props.projectId, source) : undefined
    if (source && !existing) return
    if (existing) {
      const copy = AutomationInput.parse(structuredClone(toRaw(existing)))
      rule.value = props.from ? { ...copy, name: `${copy.name} (2)` } : copy
      reference.value = props.from ? '' : JSON.stringify(copy)
    } else {
      const status = automations.status[props.projectId]
      rule.value = isTemplateId(props.template)
        ? automationTemplate(props.template, { ...ctx.value, status })
        : blankAutomation()
      reference.value = ''
    }
    filled = key
  },
  { immediate: true },
)

// ── Editing ──

/** Triggers left for another: found again when coming back to them. */
const drafts = reactive<Partial<Record<TriggerType, AutomationTrigger>>>({})
const action = computed(() => rule.value!.actions[0])
/** Action the trigger ruled out: it comes back with a trigger that allows it. */
let ruledOut: AutomationAction | undefined
const spec = computed(() => triggerSpec(rule.value!.trigger.type))

function change(patch: Partial<AutomationInput>, fix = true) {
  const next = { ...rule.value!, ...patch }
  rule.value = fix ? repair(next, ctx.value!) : next
}
/** The trigger decides of the actions: one it rules out is only set aside. */
function changeTrigger(trigger: AutomationTrigger) {
  const before = action.value
  const back = ruledOut && !actionProblem(trigger, ruledOut.type) ? ruledOut : undefined
  change({ trigger, ...(back && { actions: [back] }) })
  if (back) ruledOut = undefined
  else if (action.value.type !== before.type) ruledOut = before
}
function setTrigger(type: TriggerType) {
  const { trigger } = rule.value!
  drafts[trigger.type] = trigger
  const defaults = {
    timezone: userTimezone(),
    account: automations.status[props.projectId]?.login,
  }
  changeTrigger(drafts[type] ?? withTrigger(trigger, type, defaults))
}
/** These decide of what the event gives: the rest of the form follows. */
const DECISIVE = ['moment', 'result', 'on']
function setTriggerField(key: string, value: unknown) {
  const trigger = { ...rule.value!.trigger, [key]: value } as AutomationTrigger
  if (DECISIVE.includes(key)) changeTrigger(trigger)
  else change({ trigger }, false)
}
function setAction(type: ActionType) {
  ruledOut = undefined
  change({ actions: [withAction(action.value, type)] })
}
function setActionField(key: string, value: unknown) {
  ruledOut = undefined
  change({ actions: [{ ...action.value, [key]: value } as AutomationAction] }, key === 'output')
}
/** Only asked when the trigger lets anyone in: there is nothing to lift otherwise. */
const external = computed(() => !spec.value.trusted(rule.value!.trigger))
const setTrustExternal = (trustExternal: boolean) => change({ trustExternal })
const setTicket = (patch: Partial<AutomationInput['ticket']>) =>
  change({ ticket: { ...rule.value!.ticket, ...patch } }, 'mode' in patch)
const setLimits = (patch: Partial<AutomationInput['limits']>) =>
  change({ limits: { ...rule.value!.limits, ...patch } }, false)
const setNotify = (patch: Partial<AutomationNotify>) =>
  change({ notify: { ...rule.value!.notify, ...patch } }, false)
/** A moment this action cannot go through stays chosen, for another action. */
function toggleMoment(moment: NotifyMoment, wanted: boolean) {
  const { on } = rule.value!.notify
  setNotify({
    on: NotifyMoment.options.filter((m) => (m === moment ? wanted : on.includes(m))),
  })
}

const values = computed(() => rule.value!.trigger as unknown as Record<string, unknown>)
const actionValues = computed<Record<string, unknown>>(() => ({
  ...action.value,
  ticketMode: rule.value!.ticket.mode,
  hasTarget: spec.value.targets(rule.value!.trigger).length > 0,
}))
const shown = (fields: readonly Field[], from: Record<string, unknown>) =>
  fields.filter((field) => !field.when || field.when(from))
const triggerFields = computed(() => shown(spec.value.fields, values.value))
const mainFields = computed(() => triggerFields.value.filter((f) => !f.advanced))
const moreFields = computed(() => triggerFields.value.filter((f) => f.advanced))
/** The folded filters open by themselves when one is filled in. */
const moreFilled = computed(() =>
  moreFields.value.some(({ key }) => {
    const value = values.value[key]
    if (key === 'branches') return JSON.stringify(value) !== JSON.stringify(['@default'])
    return Array.isArray(value) ? value.length > 0 : value === true
  }),
)
const actionFields = computed(() =>
  shown(ACTION_TYPES[action.value.type].fields, actionValues.value),
)
const profiles = computed(() => fittingProfiles(rule.value!, ctx.value!))
const optionReason = (key: string, option: string) =>
  optionProblem(rule.value!, key, option, ctx.value!)

const triggerChoices = computed(() =>
  TriggerType.options.map((type) => ({ type, problem: triggerProblem(type, ctx.value!.forge) })),
)
const actionChoices = computed(() =>
  ActionType.options.map((type) => ({ type, problem: actionProblem(rule.value!.trigger, type) })),
)
const ticketChoices = computed(() =>
  TicketMode.options.map((mode) => ({ mode, problem: ticketModeProblem(action.value, mode) })),
)
const columns = computed(() => {
  const { trigger, ticket } = rule.value!
  const trusted = isTrusted(rule.value!)
  return ctx.value!.workflow.columns.map((column) => ({
    id: column.id,
    title: sharedColumnTitle(column, currentLocale()),
    problem: triggerRefusal(
      trigger,
      ticketColumnProblem(ctx.value!.workflow, column.id, ticket.mode, trusted),
    ),
  }))
})
/** Why some columns cannot be chosen. */
const columnReason = computed(() => columns.value.find((c) => c.problem)?.problem)
const moments = computed(() => notifyMoments(rule.value!))
const givesPr = computed(() => spec.value.targets(rule.value!.trigger).includes('pr'))

// ── Saving ──

const sentence = computed(() => rule.value && ctx.value && summary(rule.value, ctx.value))
const problem = computed(() => {
  if (!rule.value || !ctx.value) return undefined
  if (!rule.value.name.trim()) return { code: 'automationNameRequired' }
  return automationProblem(rule.value, ctx.value)
})
/** Filling in the authors would lift the refusal. */
const wantsAuthors = computed(() =>
  [
    'automationUntrustedWrite',
    'automationUntrustedMerge',
    'automationUntrustedColumn',
    'automationProfileExecutes',
  ].includes(problem.value?.code ?? ''),
)
const form = useTemplateRef<HTMLFormElement>('form')
const focusAuthors = () =>
  form.value?.querySelector<HTMLInputElement>('[data-field="authors"] input')?.focus()
const dirty = computed(() => JSON.stringify(rule.value) !== reference.value)
const saving = ref(false)
const saved = ref(false)
const error = ref<string>()
watch(rule, () => (saved.value = false))

async function save() {
  if (problem.value || saving.value) return
  saving.value = true
  error.value = undefined
  try {
    const result = await automations.save(props.projectId, props.automationId, rule.value!)
    rule.value = AutomationInput.parse(result)
    reference.value = JSON.stringify(rule.value)
    if (!props.automationId) {
      filled = `${result.id}||`
      await router.replace({
        name: 'automation',
        params: { projectId: props.projectId, automationId: result.id },
      })
    }
    // After the watcher of the rule, which clears it.
    await nextTick()
    saved.value = true
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    saving.value = false
  }
}

const deletion = useTemplateRef<InstanceType<typeof ConfirmDialog>>('deletion')
async function remove() {
  await automations.deleteRule(props.projectId, props.automationId!)
  await router.push({ name: 'automations', params: { projectId: props.projectId } })
}

// ── Preview and launch ──

const preview = ref<AutomationPreview>()
const previewing = ref(false)
const previewError = ref<string>()
watch(
  () => JSON.stringify(rule.value?.trigger),
  () => {
    preview.value = undefined
    previewError.value = undefined
  },
)
async function runPreview() {
  previewing.value = true
  previewError.value = undefined
  try {
    preview.value = await api.previewAutomation(props.projectId, {
      trigger: rule.value!.trigger,
      id: props.automationId,
    })
  } catch (e) {
    previewError.value = (e as Error).message
  } finally {
    previewing.value = false
  }
}
const launching = ref(false)
const off = computed(() => automations.isOff(props.projectId))
async function launch(key?: string) {
  launching.value = true
  previewError.value = undefined
  try {
    const { id } = await automations.launch(props.projectId, props.automationId!, key)
    await router.push({
      name: 'execution',
      params: { projectId: props.projectId, executionId: id },
    })
  } catch (e) {
    previewError.value = (e as Error).message
  } finally {
    launching.value = false
  }
}
</script>

<template>
  <div>
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope scope-project">{{ $t('sidebar.project') }}</span>
        <RouterLink :to="{ name: 'board', params: { projectId } }">
          {{ project?.name ?? projectId }}
        </RouterLink>
        <span aria-hidden="true">/</span>
        <RouterLink :to="{ name: 'automations', params: { projectId } }">
          {{ $t('nav.automations') }}
        </RouterLink>
      </nav>
      <h1>
        {{ automationId ? stored?.name || $t('automations.form.edit') : $t('automations.new') }}
      </h1>
    </header>

    <p v-if="loadError" class="empty error-text" role="alert">{{ loadError }}</p>
    <p v-else-if="!rule || !ctx" class="empty">{{ $t('common.loading') }}</p>
    <div v-else class="page-body">
      <form ref="form" class="page-main" novalidate @submit.prevent="save">
        <p class="card sentence" role="status">{{ sentence }}</p>

        <section class="card panel">
          <div class="field">
            <label for="automation-name">{{ $t('automations.form.name') }}</label>
            <input
              id="automation-name"
              v-model="rule.name"
              class="input"
              maxlength="80"
              :placeholder="$t('automations.form.namePlaceholder')"
            />
          </div>
          <label class="check">
            <input v-model="rule.enabled" type="checkbox" />
            {{ $t('automations.form.enabled') }}
          </label>
        </section>

        <section class="card panel" aria-labelledby="when-title">
          <h2 id="when-title">{{ $t('automations.form.when') }}</h2>
          <fieldset class="choices">
            <legend class="visually-hidden">{{ $t('automations.form.when') }}</legend>
            <label v-for="{ type, problem: reason } in triggerChoices" :key="type" class="choice">
              <input
                type="radio"
                name="trigger"
                :value="type"
                :checked="rule.trigger.type === type"
                :disabled="!!reason"
                @change="setTrigger(type)"
              />
              <span class="choice-text">
                <span class="choice-title">{{ $t(`automations.triggers.${type}.name`) }}</span>
                <span class="choice-desc">
                  {{ reason ? errorText(reason) : $t(`automations.triggers.${type}.desc`) }}
                </span>
              </span>
            </label>
          </fieldset>
          <AutomationField
            v-for="field in mainFields"
            :key="`${rule.trigger.type}-${field.key}`"
            :field="field"
            :data-field="field.key"
            :model-value="values[field.key]"
            :problem="optionReason"
            @update:model-value="setTriggerField(field.key, $event)"
          />
          <details v-if="moreFields.length" :open="moreFilled">
            <summary>{{ $t('automations.form.moreFilters') }}</summary>
            <div class="more">
              <AutomationField
                v-for="field in moreFields"
                :key="`${rule.trigger.type}-${field.key}`"
                :field="field"
                :model-value="values[field.key]"
                @update:model-value="setTriggerField(field.key, $event)"
              />
            </div>
          </details>
          <template v-if="external">
            <label class="check">
              <input
                type="checkbox"
                aria-describedby="trust-external-hint"
                :checked="rule.trustExternal"
                @change="setTrustExternal(($event.target as HTMLInputElement).checked)"
              />
              {{ $t('automations.form.trustExternal') }}
            </label>
            <p id="trust-external-hint" :class="rule.trustExternal ? 'note warn' : 'hint'">
              {{
                $t(
                  rule.trustExternal
                    ? 'automations.form.trustExternalOn'
                    : 'automations.form.trustExternalHint',
                )
              }}
            </p>
          </template>
        </section>

        <section class="card panel" aria-labelledby="do-title">
          <h2 id="do-title">{{ $t('automations.form.do') }}</h2>
          <fieldset class="choices">
            <legend class="visually-hidden">{{ $t('automations.form.do') }}</legend>
            <label v-for="{ type, problem: reason } in actionChoices" :key="type" class="choice">
              <input
                type="radio"
                name="action"
                :value="type"
                :checked="action.type === type"
                :disabled="!!reason"
                @change="setAction(type)"
              />
              <span class="choice-text">
                <span class="choice-title">{{ $t(`automations.actionTypes.${type}.name`) }}</span>
                <span class="choice-desc">
                  {{ reason ? errorText(reason) : $t(`automations.actionTypes.${type}.desc`) }}
                </span>
              </span>
            </label>
          </fieldset>
          <p v-if="rule.ticket.mode === 'create'" class="note">
            {{ $t('automations.form.columnDecides') }}
          </p>
          <AutomationField
            v-for="field in actionFields"
            :key="`${action.type}-${field.key}`"
            :field="field"
            :model-value="actionValues[field.key]"
            :profiles="profiles"
            :variables="spec.variables"
            :problem="optionReason"
            @update:model-value="setActionField(field.key, $event)"
          />
          <p v-if="pushesToBots(rule)" class="note warn">{{ $t('automations.form.botBranch') }}</p>
        </section>

        <section class="card panel" aria-labelledby="ticket-title">
          <h2 id="ticket-title">{{ $t('automations.form.ticket') }}</h2>
          <fieldset class="choices">
            <legend class="visually-hidden">{{ $t('automations.form.ticket') }}</legend>
            <label v-for="{ mode, problem: reason } in ticketChoices" :key="mode" class="choice">
              <input
                type="radio"
                name="ticket"
                :value="mode"
                :checked="rule.ticket.mode === mode"
                :disabled="!!reason"
                @change="setTicket({ mode })"
              />
              <span class="choice-text">
                <span class="choice-title">{{ $t(`automations.ticketModes.${mode}.name`) }}</span>
                <span class="choice-desc">
                  {{ reason ? errorText(reason) : $t(`automations.ticketModes.${mode}.desc`) }}
                </span>
              </span>
            </label>
          </fieldset>
          <template v-if="rule.ticket.mode !== 'none'">
            <div class="field">
              <label for="ticket-column">{{ $t('automations.form.column') }}</label>
              <select
                id="ticket-column"
                class="input"
                :value="rule.ticket.column"
                @change="setTicket({ column: ($event.target as HTMLSelectElement).value })"
              >
                <option value="" disabled></option>
                <option v-for="c in columns" :key="c.id" :value="c.id" :disabled="!!c.problem">
                  {{ c.title }}
                </option>
              </select>
              <span class="hint" role="status">{{ columnNote(rule, ctx) }}</span>
              <span v-if="columnReason" class="hint">{{ errorText(columnReason) }}</span>
            </div>
            <div v-if="rule.ticket.mode === 'agent'" class="field">
              <label for="ticket-max">{{ $t('automations.form.maxTickets') }}</label>
              <input
                id="ticket-max"
                class="input narrow"
                type="number"
                min="1"
                max="20"
                :value="rule.ticket.max"
                @change="setTicket({ max: ($event.target as HTMLInputElement).valueAsNumber || 1 })"
              />
            </div>
          </template>
        </section>

        <section class="card panel" aria-labelledby="limits-title">
          <h2 id="limits-title">{{ $t('automations.form.limits') }}</h2>
          <div class="field">
            <label for="limit-day">{{ $t('automations.form.perDay') }}</label>
            <input
              id="limit-day"
              class="input narrow"
              type="number"
              min="1"
              max="500"
              :value="rule.limits.perDay"
              @change="
                setLimits({ perDay: ($event.target as HTMLInputElement).valueAsNumber || 1 })
              "
            />
            <span class="hint">{{ $t('automations.form.perDayHint') }}</span>
          </div>
          <div v-if="givesPr" class="field">
            <label for="limit-attempts">{{ $t('automations.form.attempts') }}</label>
            <input
              id="limit-attempts"
              class="input narrow"
              type="number"
              min="1"
              max="20"
              :value="rule.limits.attempts"
              @change="
                setLimits({ attempts: ($event.target as HTMLInputElement).valueAsNumber || 1 })
              "
            />
            <span class="hint">{{ $t('automations.form.attemptsHint') }}</span>
          </div>
        </section>

        <section class="card panel" aria-labelledby="notify-title">
          <h2 id="notify-title">{{ $t('automations.form.notify') }}</h2>
          <fieldset class="choices">
            <legend class="visually-hidden">{{ $t('automations.form.notify') }}</legend>
            <label
              v-for="mode in AutomationNotify.shape.mode.unwrap().options"
              :key="mode"
              class="choice"
            >
              <input
                type="radio"
                name="notify"
                :value="mode"
                :checked="rule.notify.mode === mode"
                @change="setNotify({ mode })"
              />
              <span class="choice-text">
                <span class="choice-title">{{ $t(`automations.notifyModes.${mode}.name`) }}</span>
                <span class="choice-desc">{{ $t(`automations.notifyModes.${mode}.desc`) }}</span>
              </span>
            </label>
          </fieldset>
          <fieldset v-if="rule.notify.mode === 'custom'">
            <legend>{{ $t('automations.form.notifyWhen') }}</legend>
            <label v-for="moment in moments" :key="moment" class="check">
              <input
                type="checkbox"
                :checked="rule.notify.on.includes(moment)"
                @change="toggleMoment(moment, ($event.target as HTMLInputElement).checked)"
              />
              {{ $t(`automations.notifyMoments.${moment}`) }}
            </label>
          </fieldset>
          <p v-if="rule.ticket.mode === 'create' && rule.notify.mode !== 'settings'" class="note">
            {{ $t('automations.form.notifyTicket') }}
          </p>
          <p class="hint">{{ $t('automations.form.notifyHint') }}</p>
        </section>

        <p v-if="problem" class="error-text" role="alert">
          {{ errorText(problem) }}
          <button v-if="wantsAuthors" type="button" class="btn btn-sm" @click="focusAuthors">
            {{ $t('automations.form.fillAuthors') }}
          </button>
        </p>
        <p v-if="error" class="error-text" role="alert">{{ error }}</p>
        <div class="buttons">
          <button type="submit" class="btn btn-primary" :disabled="!!problem || saving">
            {{ $t('common.save') }}
          </button>
          <span v-if="saved && !dirty" class="ok-text" role="status">
            {{ $t('automations.form.saved') }}
          </span>
          <span v-else-if="automationId && dirty" class="muted">{{ $t('common.unsaved') }}</span>
          <span class="spacer"></span>
          <template v-if="automationId">
            <RouterLink
              :to="{
                name: 'automation-new',
                params: { projectId },
                query: { from: automationId },
              }"
              class="btn"
            >
              {{ $t('automations.duplicate') }}
            </RouterLink>
            <button type="button" class="btn btn-danger" @click="deletion?.open()">
              {{ $t('common.delete') }}
            </button>
          </template>
        </div>
      </form>

      <aside class="page-aside" :aria-label="$t('automations.preview.title')">
        <section class="card panel preview" aria-labelledby="preview-title">
          <h2 id="preview-title">{{ $t('automations.preview.title') }}</h2>
          <p class="hint">{{ $t('automations.preview.hint') }}</p>
          <button type="button" class="btn btn-md" :disabled="previewing" @click="runPreview">
            {{ $t('automations.preview.show') }}
          </button>
          <p v-if="previewError" class="error-text" role="alert">{{ previewError }}</p>
          <template v-if="preview">
            <ul v-if="preview.dates.length" class="items">
              <li v-for="date in preview.dates" :key="date">{{ dateTime(date) }}</li>
            </ul>
            <p v-else-if="!preview.items.length" class="hint">
              {{ $t('automations.preview.empty') }}
            </p>
            <ul v-else class="items">
              <li v-for="item in preview.items" :key="item.key">
                <span class="item">
                  <a v-if="item.url" :href="item.url" target="_blank" rel="noopener">
                    {{ item.title }}
                  </a>
                  <span v-else>{{ item.title }}</span>
                  <span class="hint">
                    <template v-if="item.target">{{ targetLabel(item.target) }}</template>
                    <template v-if="item.author"> · {{ item.author }}</template>
                    <template v-if="item.handled">
                      · {{ $t('automations.preview.handled') }}
                    </template>
                  </span>
                </span>
                <button
                  v-if="automationId && !dirty"
                  type="button"
                  class="btn btn-sm"
                  :disabled="launching || off"
                  :aria-label="$t('automations.preview.launchOn', { title: item.title })"
                  @click="launch(item.key)"
                >
                  {{ $t('automations.preview.launch') }}
                </button>
              </li>
            </ul>
          </template>
          <button
            v-if="automationId && rule.trigger.type === 'schedule'"
            type="button"
            class="btn btn-md"
            :disabled="dirty || launching || off"
            @click="launch()"
          >
            {{ $t('automations.preview.launchNow') }}
          </button>
          <p v-if="!automationId || dirty" class="hint">
            {{ $t('automations.preview.saveFirst') }}
          </p>
          <p v-else-if="off" class="hint">{{ errorText({ code: 'automationsOff' }) }}</p>
        </section>
      </aside>
    </div>

    <ConfirmDialog
      ref="deletion"
      :title="$t('automations.deleteTitle', { name: stored?.name ?? '' })"
      :confirm-label="$t('common.delete')"
      :action="remove"
    >
      <p>{{ $t('automations.deleteText') }}</p>
    </ConfirmDialog>
  </div>
</template>

<style scoped>
.sentence {
  position: sticky;
  top: 0;
  z-index: 5;
  margin: 0;
  padding: 14px 20px;
  border-color: var(--accent);
  font-size: 15px;
  font-weight: 500;
}
.choices {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
}
.choice:has(input:disabled) {
  cursor: not-allowed;
}
.choice:has(input:disabled) .choice-title {
  opacity: 0.55;
}
.more {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-top: 14px;
}
summary {
  cursor: pointer;
  font-weight: 500;
  color: var(--muted);
}
.note,
.hint,
.panel p {
  margin: 0;
}
.note {
  padding: 10px 12px;
  border-radius: var(--radius);
  background: var(--surface-subtle);
  font-size: 13px;
}
.warn {
  background: var(--warn-soft);
  color: var(--warn-text);
}
.hint,
.muted {
  font-size: 12px;
  color: var(--subtle);
}
.narrow {
  width: 140px;
}
.buttons {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.preview .btn {
  width: fit-content;
}
.items {
  margin: 0;
  padding: 0;
  list-style: none;
}
.items li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
  border-top: 1px solid var(--border-soft);
}
.item {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow-wrap: anywhere;
}
</style>
