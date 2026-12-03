<script setup lang="ts">
import {
  AGENT_LABELS,
  HARNESS_EFFORTS,
  HARNESSES,
  type Effort,
  type HarnessId,
} from '@kanbrigade/shared'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import { useDismiss } from '@/composables/useDismiss'
import { t } from '@/i18n'
import { normalize } from '@/lib/conversations'
import { effortLabel } from '@/lib/labels'
import { useSettingsStore } from '@/stores/settings'

/**
 * Agent, model and effort of the chat, one button in the composer. The agent is chosen before the
 * first message, then fixed; the model and the effort apply to the next messages.
 */
const props = defineProps<{
  id: string
  agent: HarnessId
  agents: readonly HarnessId[]
  /** The conversation exists: its agent can no longer change. */
  locked: boolean
  model: string
  /** Label of the empty choice, with the model it resolves to. */
  defaultLabel: string
  effort: Effort
  /** Label of the empty effort, with the effort it resolves to. */
  defaultEffortLabel: string
  disabled?: boolean
  disabledReason?: string
}>()
const emit = defineEmits<{
  'update:agent': [agent: HarnessId]
  'update:model': [model: string]
  'update:effort': [effort: Effort]
}>()

const settings = useSettingsStore()
const root = useTemplateRef<HTMLElement>('root')
const trigger = useTemplateRef<HTMLButtonElement>('trigger')
const search = useTemplateRef<HTMLInputElement>('search')
const list = useTemplateRef<HTMLElement>('list')
const free = useTemplateRef<HTMLInputElement>('free')
const open = ref(false)
const query = ref('')
const active = ref(0)

useDismiss(root, open)

/** A long list gets a search field. */
const SEARCH_FROM = 7

/** Free entry when the harness could not list its models. */
const freeModel = computed(() => !!settings.models && !settings.hasModels(props.agent))
const allOptions = computed(() => [
  { value: '', label: props.defaultLabel },
  ...settings.modelOptions(props.agent, props.model),
])
const searchable = computed(() => allOptions.value.length >= SEARCH_FROM)
const options = computed(() => {
  const q = normalize(query.value.trim())
  if (!q) return allOptions.value
  return allOptions.value.filter(
    (o) => o.value && (normalize(o.label).includes(q) || normalize(o.value).includes(q)),
  )
})
const switchable = computed(() => !props.locked && props.agents.length > 1)
const modelText = computed(() => {
  const model = props.model ? settings.modelLabel(props.agent, props.model) : t('common.default')
  return props.effort ? `${model} · ${effortLabel(props.effort)}` : model
})
const effortOptions = computed<{ value: Effort; label: string }[]>(() => [
  { value: '', label: props.defaultEffortLabel },
  ...HARNESS_EFFORTS[props.agent].map((level) => ({ value: level, label: effortLabel(level) })),
])

watch(query, () => (active.value = 0))

function toggle() {
  if (props.disabled) return
  if (open.value) return close()
  open.value = true
  query.value = ''
  active.value = Math.max(
    0,
    options.value.findIndex((o) => o.value === props.model),
  )
  void nextTick(focusInside)
}

function focusInside() {
  if (freeModel.value) free.value?.focus()
  else if (searchable.value) search.value?.focus()
  else list.value?.focus()
}

function close(refocus = false) {
  open.value = false
  if (refocus) trigger.value?.focus()
}

function choose(value: string) {
  if (value !== props.model) emit('update:model', value)
  close(true)
}

function chooseEffort(value: Effort) {
  if (value !== props.effort) emit('update:effort', value)
}

/** ← and →: the previous or next level, without leaving the model list. */
function stepEffort(step: number) {
  const options = effortOptions.value
  const index = options.findIndex((o) => o.value === props.effort)
  const next = Math.min(options.length - 1, Math.max(0, index + step))
  chooseEffort(options[next]!.value)
}

function chooseAgent(agent: HarnessId) {
  if (agent === props.agent) return
  emit('update:agent', agent)
  query.value = ''
  active.value = 0
  void nextTick(focusInside)
}

function onKeydown(event: KeyboardEvent) {
  if (!open.value) return
  if (event.key === 'Escape') {
    event.stopPropagation()
    close(true)
    return
  }
  if (event.key === 'Tab' && switchable.value) {
    event.preventDefault()
    const index = props.agents.indexOf(props.agent)
    const step = event.shiftKey ? props.agents.length - 1 : 1
    chooseAgent(props.agents[(index + step) % props.agents.length]!)
    return
  }
  // Left and right arrows move the cursor in a text field.
  const typing = event.target instanceof HTMLInputElement
  if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !typing) {
    event.preventDefault()
    stepEffort(event.key === 'ArrowLeft' ? -1 : 1)
    return
  }
  if (freeModel.value) return
  const count = options.value.length
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && count) {
    event.preventDefault()
    active.value = (active.value + (event.key === 'ArrowDown' ? 1 : count - 1)) % count
    document.getElementById(`${props.id}-option-${active.value}`)?.scrollIntoView({
      block: 'nearest',
    })
  } else if (event.key === 'Enter' && count) {
    event.preventDefault()
    choose(options.value[active.value]!.value)
  }
}

function applyFree(event: Event) {
  choose((event.target as HTMLInputElement).value.trim())
}
</script>

<template>
  <div ref="root" class="picker" @keydown="onKeydown">
    <button
      :id="id"
      ref="trigger"
      type="button"
      class="pill"
      aria-haspopup="dialog"
      :aria-expanded="open"
      :aria-label="t('chat.picker.label', { agent: AGENT_LABELS[agent], model: modelText })"
      :disabled="disabled"
      :title="disabled ? disabledReason : undefined"
      @click="toggle"
    >
      <span class="avatar" aria-hidden="true">{{ HARNESSES[agent].avatar }}</span>
      <span class="agent">{{ AGENT_LABELS[agent] }}</span>
      <span class="sep" aria-hidden="true">·</span>
      <span class="model">{{ modelText }}</span>
      <AppIcon :name="disabled ? 'lock' : 'chevron-down'" :size="14" :stroke-width="2" />
    </button>

    <div v-if="open" class="popover dropdown" role="dialog" :aria-label="t('chat.picker.title')">
      <div v-if="locked" class="locked">
        <span class="avatar big" aria-hidden="true">{{ HARNESSES[agent].avatar }}</span>
        <span class="locked-text">
          <strong>{{ AGENT_LABELS[agent] }}</strong>
          <span>{{ t('chat.picker.agentLocked') }}</span>
        </span>
        <AppIcon name="lock" :size="15" class="lock" />
      </div>
      <div v-else-if="switchable" class="tabs-wrap">
        <div class="segmented tabs" role="tablist" :aria-label="t('chat.picker.agents')">
          <button
            v-for="choice in agents"
            :key="choice"
            type="button"
            role="tab"
            tabindex="-1"
            :aria-selected="choice === agent"
            @click="chooseAgent(choice)"
          >
            {{ AGENT_LABELS[choice] }}
          </button>
        </div>
      </div>

      <div v-if="freeModel" class="free">
        <label :for="`${id}-free`">{{ t('chat.picker.free') }}</label>
        <input
          :id="`${id}-free`"
          ref="free"
          class="input mono"
          :value="model"
          :placeholder="defaultLabel"
          @keydown.enter.prevent="applyFree"
        />
      </div>
      <template v-else>
        <div v-if="searchable" class="search">
          <label :for="`${id}-search`" class="visually-hidden">{{ t('chat.picker.search') }}</label>
          <AppIcon name="search" :size="16" class="search-icon" />
          <input
            :id="`${id}-search`"
            ref="search"
            v-model="query"
            type="search"
            class="input"
            role="combobox"
            aria-autocomplete="list"
            :aria-controls="`${id}-options`"
            :aria-expanded="true"
            :aria-activedescendant="options.length ? `${id}-option-${active}` : undefined"
            :placeholder="t('chat.picker.search')"
            autocomplete="off"
          />
        </div>
        <div class="popover-section">
          {{
            locked
              ? t('chat.picker.modelsNext')
              : t('chat.picker.models', { agent: AGENT_LABELS[agent] })
          }}
        </div>
        <div
          :id="`${id}-options`"
          ref="list"
          class="options"
          role="listbox"
          :tabindex="searchable ? -1 : 0"
          :aria-label="t('chat.picker.modelsNext')"
          :aria-activedescendant="
            !searchable && options.length ? `${id}-option-${active}` : undefined
          "
        >
          <div
            v-for="(option, index) in options"
            :id="`${id}-option-${index}`"
            :key="option.value"
            role="option"
            class="menu-item"
            :class="{ active: index === active }"
            :aria-selected="option.value === model"
            :title="option.value || undefined"
            @mousedown.prevent="choose(option.value)"
            @mousemove="active = index"
          >
            <span class="check">
              <AppIcon v-if="option.value === model" name="check" :size="16" :stroke-width="2.2" />
            </span>
            <span class="option-label">{{ option.label }}</span>
          </div>
          <p v-if="!options.length" class="nothing">{{ t('chat.picker.noMatch') }}</p>
        </div>
      </template>

      <div class="popover-section">{{ t('chat.picker.effortsNext') }}</div>
      <div class="efforts" role="radiogroup" :aria-label="t('chat.picker.effortsNext')">
        <button
          v-for="option in effortOptions"
          :key="option.value"
          type="button"
          role="radio"
          tabindex="-1"
          class="effort"
          :aria-checked="option.value === effort"
          @click="chooseEffort(option.value)"
        >
          {{ option.label }}
        </button>
      </div>

      <div class="popover-footer">
        <span v-if="switchable"><kbd>⇥</kbd> {{ t('chat.picker.agentKey') }}</span>
        <span><kbd>←</kbd> <kbd>→</kbd> {{ t('chat.picker.effortKey') }}</span>
        <span v-if="!freeModel"><kbd>↑</kbd> <kbd>↓</kbd> {{ t('chat.picker.navigate') }}</span>
        <span><kbd>↵</kbd> {{ t('chat.picker.choose') }}</span>
        <span><kbd>Esc</kbd> {{ t('chat.picker.close') }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.picker {
  position: relative;
  min-width: 0;
}
.pill {
  max-width: 100%;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  padding: 0 10px 0 4px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 13px;
}
.pill:hover:not(:disabled),
.pill[aria-expanded='true'] {
  border-color: var(--border-hover);
  background: var(--surface-subtle);
}
.pill:disabled {
  background: var(--surface-subtle);
  color: var(--subtle);
}
.pill > svg {
  flex: 0 0 auto;
  color: var(--subtle);
}
.avatar {
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  border-radius: 999px;
  background: var(--rail-selected);
  color: var(--on-rail);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 600;
}
.pill:disabled .avatar {
  background: var(--status-backlog);
}
.avatar.big {
  width: 28px;
  height: 28px;
  border-radius: var(--radius);
}
.agent {
  white-space: nowrap;
}
.sep {
  color: var(--subtle);
}
.model {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.dropdown {
  position: absolute;
  left: 0;
  bottom: calc(100% + 8px);
  width: min(340px, calc(100vw - 32px));
  display: flex;
  flex-direction: column;
  max-height: min(480px, calc(100vh - 160px));
}
.locked {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border-soft);
}
.locked-text {
  flex: 1;
  display: flex;
  flex-direction: column;
  font-size: 12px;
  color: var(--subtle);
}
.locked-text strong {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}
.lock {
  color: var(--subtle);
}
.tabs-wrap {
  padding: 10px 10px 0;
}
.tabs {
  width: 100%;
}
.tabs button[aria-selected='true'] {
  background: var(--segmented-active);
  color: var(--text);
}
.tabs button {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 0 8px;
  font-size: 12px;
}
.search {
  position: relative;
  padding: 10px 10px 2px;
}
.search-icon {
  position: absolute;
  left: 21px;
  top: 20px;
  color: var(--subtle);
  pointer-events: none;
}
.search .input {
  width: 100%;
  height: 36px;
  padding: 0 10px 0 34px;
  font-size: 13px;
}
.options {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 6px 6px;
  outline: none;
}
.options .menu-item {
  cursor: pointer;
}
.check {
  flex: 0 0 auto;
  width: 16px;
  display: flex;
  color: var(--accent);
}
.option-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.free {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  font-size: 12px;
  color: var(--muted);
}
.free .input {
  height: 36px;
  font-size: 13px;
}
.efforts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0 12px 10px;
}
.effort {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 12px;
}
.effort:hover {
  border-color: var(--border-hover);
  background: var(--surface-subtle);
}
.effort[aria-checked='true'] {
  border-color: var(--accent);
  color: var(--accent);
  font-weight: 500;
}
.nothing {
  margin: 12px 10px;
  font-size: 13px;
  color: var(--subtle);
}
</style>
