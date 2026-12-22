<script setup lang="ts">
import type { AgentProfile, AutomationField, ErrorInfo, EventVariable } from '@kanbrigade/shared'
import { computed, nextTick, useId, useTemplateRef } from 'vue'
import TagInput from './TagInput.vue'
import { i18n } from '@/i18n'
import { errorText } from '@/lib/errors'

/** A field of the catalogue of triggers and actions, drawn from its kind. */
const props = defineProps<{
  field: AutomationField
  /** Profiles that can do the work. */
  profiles?: readonly AgentProfile[]
  /** What the event tells, for the instructions. */
  variables?: readonly EventVariable[]
  /** Why an option cannot be chosen. */
  problem?: (key: string, option: string) => ErrorInfo | undefined
}>()
const model = defineModel<unknown>({ required: true })

const id = useId()
const text = computed({
  get: () => String(model.value ?? ''),
  set: (value: string) => (model.value = value),
})
const list = computed({
  get: () => model.value as string[],
  set: (value: string[]) => (model.value = value),
})
const flag = computed({
  get: () => model.value === true,
  set: (value: boolean) => (model.value = value),
})

/** A choice keeps the type of its value: the days of the week are numbers. */
function choose(option: string) {
  model.value = typeof model.value === 'number' ? Number(option) : option
}
function setNumber(event: Event) {
  const value = (event.target as HTMLInputElement).valueAsNumber
  if (Number.isFinite(value)) model.value = value
}
const options = computed(() =>
  (props.field.options ?? []).map((value) => {
    const problem = props.problem?.(props.field.key, value)
    return {
      value,
      reason: problem && errorText(problem),
      desc: describe(value),
    }
  }),
)
/** Some options say more than their name. */
function describe(value: string): string | undefined {
  const key = `automations.optionHints.${props.field.key}.${value}`
  return i18n.global.te(key) ? i18n.global.t(key) : undefined
}
/** Long choices read better as cards. */
const cards = computed(() => options.value.some((o) => o.desc))

const timezones = Intl.supportedValuesOf('timeZone')
const zones = computed(() => [...new Set(['UTC', text.value, ...timezones])].filter(Boolean))

const area = useTemplateRef<HTMLTextAreaElement>('area')
async function insert(event: Event) {
  const select = event.target as HTMLSelectElement
  const variable = `{{${select.value}}}`
  select.value = ''
  const at = area.value?.selectionStart ?? text.value.length
  const end = area.value?.selectionEnd ?? at
  text.value = text.value.slice(0, at) + variable + text.value.slice(end)
  await nextTick()
  area.value?.focus()
  area.value?.setSelectionRange(at + variable.length, at + variable.length)
}
const hintId = computed(() => (props.field.hint ? `${id}-hint` : undefined))
</script>

<template>
  <label v-if="field.kind === 'toggle'" class="check">
    <input v-model="flag" type="checkbox" />
    <span>
      {{ $t(`automations.fields.${field.key}`) }}
      <span v-if="field.hint" class="hint">{{ $t(`automations.hints.${field.key}`) }}</span>
    </span>
  </label>

  <fieldset v-else-if="field.kind === 'choice' && cards" class="cards">
    <legend>{{ $t(`automations.fields.${field.key}`) }}</legend>
    <label
      v-for="option in options"
      :key="option.value"
      class="choice"
      :class="{ off: option.reason }"
    >
      <input
        type="radio"
        :name="id"
        :value="option.value"
        :checked="text === option.value"
        :disabled="!!option.reason"
        @change="choose(option.value)"
      />
      <span class="choice-text">
        <span class="choice-title">
          {{ $t(`automations.options.${field.key}.${option.value}`) }}
        </span>
        <span class="choice-desc">{{ option.reason ?? option.desc }}</span>
      </span>
    </label>
  </fieldset>

  <fieldset v-else-if="field.kind === 'choices'">
    <legend>{{ $t(`automations.fields.${field.key}`) }}</legend>
    <div class="row">
      <label v-for="option in options" :key="option.value" class="check">
        <input v-model="list" type="checkbox" :value="option.value" />
        {{ $t(`automations.options.${field.key}.${option.value}`) }}
      </label>
    </div>
    <span v-if="field.hint" class="hint">{{ $t(`automations.hints.${field.key}`) }}</span>
  </fieldset>

  <div v-else class="field">
    <label :for="id">{{ $t(`automations.fields.${field.key}`) }}</label>
    <select
      v-if="field.kind === 'choice'"
      :id="id"
      class="input"
      :value="text"
      :aria-describedby="hintId"
      @change="choose(($event.target as HTMLSelectElement).value)"
    >
      <option v-for="o in options" :key="o.value" :value="o.value" :disabled="!!o.reason">
        {{ $t(`automations.options.${field.key}.${o.value}`) }}
      </option>
    </select>
    <select
      v-else-if="field.kind === 'profile'"
      :id="id"
      v-model="text"
      class="input"
      :aria-describedby="hintId"
    >
      <!-- Kept visible when it no longer fits: the message says why. -->
      <option v-if="!profiles?.some((p) => p.id === text)" :value="text" disabled>
        {{ text }}
      </option>
      <option v-for="p in profiles" :key="p.id" :value="p.id">{{ p.name }}</option>
    </select>
    <TagInput
      v-else-if="field.kind === 'list'"
      :id="id"
      v-model="list"
      :suggest="field.suggest"
      :describedby="hintId"
    />
    <select v-else-if="field.kind === 'timezone'" :id="id" v-model="text" class="input">
      <option v-for="zone in zones" :key="zone" :value="zone">{{ zone }}</option>
    </select>
    <template v-else-if="field.kind === 'instructions'">
      <textarea :id="id" ref="area" v-model="text" class="input" rows="6"></textarea>
      <select
        v-if="variables?.length"
        class="input insert"
        :aria-label="$t('automations.form.insert')"
        @change="insert"
      >
        <option value="">{{ $t('automations.form.insert') }}</option>
        <option v-for="v in variables" :key="v" :value="v">
          {{ $t(`automations.variables.${v}`) }}
        </option>
      </select>
    </template>
    <input
      v-else-if="field.kind === 'number'"
      :id="id"
      class="input narrow"
      type="number"
      :min="field.min"
      :max="field.max"
      :value="model"
      required
      @input="setNumber"
    />
    <input
      v-else-if="field.kind === 'time'"
      :id="id"
      v-model="text"
      class="input narrow"
      type="time"
      required
    />
    <input v-else :id="id" v-model="text" class="input" :aria-describedby="hintId" />
    <span v-if="field.hint" :id="hintId" class="hint">
      {{ $t(`automations.hints.${field.key}`) }}
    </span>
  </div>
</template>

<style scoped>
.hint {
  display: block;
  font-size: 12px;
  color: var(--subtle);
}
.narrow {
  width: 140px;
}
.insert {
  width: fit-content;
  height: 32px;
  font-size: 13px;
  color: var(--muted);
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
}
.off {
  cursor: not-allowed;
}
.off .choice-title {
  opacity: 0.55;
}
</style>
