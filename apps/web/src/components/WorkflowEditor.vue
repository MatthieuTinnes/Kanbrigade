<script setup lang="ts">
import {
  BUILTIN_PROFILES,
  findColumn,
  findProfile,
  SLUG_PATTERN,
  templateWorkflow,
  Workflow,
  type Column,
  type ColumnId,
  type WorkflowTemplateId,
} from '@kanbrigade/shared'
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { VueDraggable } from 'vue-draggable-plus'
import { columnLabel, profileLabel, roleLabel } from '@/lib/labels'
import { ACCESS_COLORS, newColumnId, roleAccess } from '@/lib/workflow'
import { useSettingsStore } from '@/stores/settings'
import AppIcon from './AppIcon.vue'
import BaseDialog from './BaseDialog.vue'
import WorkflowTemplates from './WorkflowTemplates.vue'
import { issueText } from '@/lib/errors'

/**
 * Columns of a project's board and the agent each one launches. `savedIds`: columns the
 * project already has (their id is fixed, their tickets need a new column when they go);
 * `counts`: tickets per column. Removed columns with tickets fill `moves`.
 */
const props = withDefaults(
  defineProps<{
    idPrefix: string
    savedIds?: ColumnId[]
    counts?: Record<ColumnId, number>
  }>(),
  { savedIds: () => [], counts: () => ({}) },
)
const workflow = defineModel<Workflow>({ required: true })
const moves = defineModel<Record<ColumnId, ColumnId>>('moves', { default: () => ({}) })

const { t } = useI18n()
const settings = useSettingsStore()
const profiles = computed(() => settings.settings?.agentProfiles ?? BUILTIN_PROFILES)

const selectedId = ref<ColumnId>(workflow.value.columns[1]?.id ?? workflow.value.entry)
const selected = computed(() => findColumn(workflow.value, selectedId.value))
watch(
  () => workflow.value.columns.map((c) => c.id),
  (ids) => {
    if (!ids.includes(selectedId.value)) selectedId.value = ids[0]!
  },
)

const title = (column: Column) => columnLabel(column, column.id)
const count = (id: ColumnId) => props.counts[id] ?? 0
const saved = (id: ColumnId) => props.savedIds.includes(id)
const others = computed(() => workflow.value.columns.filter((c) => c.id !== selectedId.value))
const profile = computed(() => {
  const agent = selected.value?.agent
  return agent ? findProfile(profiles.value, agent) : undefined
})

function dot(role: string | undefined): Record<string, string> {
  const access = role ? roleAccess(role) : undefined
  return access ? { background: ACCESS_COLORS[access] } : {}
}

/** Errors the server would refuse, in the interface's language when the editor knows them. */
const issues = computed(() => {
  const result = Workflow.safeParse(workflow.value)
  return result.success ? [] : [...new Set(result.error.issues.map(issueText))]
})

/** A new column's id: lowercase letters, digits and hyphens, unique. */
const idError = computed(() => {
  const column = selected.value
  if (!column || saved(column.id)) return undefined
  if (!SLUG_PATTERN.test(column.id)) return t('workflow.idInvalid')
  if (workflow.value.columns.filter((c) => c.id === column.id).length > 1) {
    return t('workflow.idTaken')
  }
  return undefined
})

function setColumns(columns: Column[]) {
  workflow.value = { ...workflow.value, columns }
}

/** Changes the selected column, keeping the workflow valid where the change implies it. */
function patch(changes: Partial<Column>) {
  setColumns(
    workflow.value.columns.map((c) => {
      if (c.id !== selectedId.value) return c
      const next = { ...c, ...changes }
      if (!next.agent) {
        next.autoStart = false
        delete next.onSuccess
        delete next.onBlocking
      } else if (!findProfile(profiles.value, next.agent)?.tools.includes('submit_review')) {
        delete next.onBlocking
      }
      if (next.agent && next.autoStart) next.chat = false
      for (const key of ['onSuccess', 'onBlocking'] as const) {
        if (next[key] === undefined) delete next[key]
      }
      return next
    }),
  )
}

function setAgent(value: string) {
  patch({
    agent: value || undefined,
    autoStart: value ? (selected.value?.autoStart ?? true) : false,
  })
}

/** A new column's id, renamed with its references. */
function setId(value: string) {
  const from = selectedId.value
  const rename = (id: ColumnId | undefined) => (id === from ? value : id)
  workflow.value = {
    entry: rename(workflow.value.entry)!,
    done: rename(workflow.value.done)!,
    columns: workflow.value.columns.map((c) => {
      const next = { ...c, id: c.id === from ? value : c.id }
      if (c.onSuccess) next.onSuccess = rename(c.onSuccess)
      if (c.onBlocking) next.onBlocking = rename(c.onBlocking)
      return next
    }),
  }
  selectedId.value = value
}

const place = computed(() => {
  if (selectedId.value === workflow.value.entry) return 'entry'
  if (selectedId.value === workflow.value.done) return 'done'
  return 'step'
})

function setPlace(value: 'step' | 'entry' | 'done') {
  const id = selectedId.value
  const next = { ...workflow.value }
  if (value === 'entry') {
    if (next.done === id) return
    next.entry = id
  } else if (value === 'done') {
    if (next.entry === id) return
    next.done = id
  }
  workflow.value = next
  if (value === 'done') patch({ agent: undefined })
}

function add() {
  const name = t('workflow.newColumn')
  const id = newColumnId(workflow.value, name)
  const columns = [...workflow.value.columns]
  const at = columns.findIndex((c) => c.id === workflow.value.done)
  columns.splice(at < 0 ? columns.length : at, 0, {
    id,
    title: name,
    autoStart: false,
    chat: false,
  })
  setColumns(columns)
  selectedId.value = id
}

// ── Removal ──

const removeDialog = useTemplateRef<InstanceType<typeof BaseDialog>>('removeDialog')
const target = ref<ColumnId>()

const removable = computed(
  () =>
    workflow.value.columns.length > 2 &&
    selectedId.value !== workflow.value.entry &&
    selectedId.value !== workflow.value.done,
)

function askRemove() {
  const id = selectedId.value
  if (!saved(id) || !count(id)) return remove(id)
  const index = workflow.value.columns.findIndex((c) => c.id === id)
  target.value = workflow.value.columns[index - 1]?.id ?? workflow.value.entry
  removeDialog.value?.open()
}

/** Removes a column and what points at it; its tickets go to `to`. */
function remove(id: ColumnId, to?: ColumnId) {
  setColumns(
    workflow.value.columns
      .filter((c) => c.id !== id)
      .map((c) => {
        const next = { ...c }
        if (next.onSuccess === id) delete next.onSuccess
        if (next.onBlocking === id) delete next.onBlocking
        return next
      }),
  )
  if (to) moves.value = { ...moves.value, [id]: to }
}

function confirmRemove() {
  remove(selectedId.value, target.value)
  removeDialog.value?.close()
}

/** Columns whose transitions point at the selected one, told in the removal dialog. */
const pointing = computed(() =>
  workflow.value.columns.filter(
    (c) => c.onSuccess === selectedId.value || c.onBlocking === selectedId.value,
  ),
)

// ── Templates ──

const templateDialog = useTemplateRef<InstanceType<typeof BaseDialog>>('templateDialog')
const template = ref<WorkflowTemplateId>('standard')

function openTemplates() {
  template.value = 'standard'
  templateDialog.value?.open()
}

/** Saved columns with tickets the template drops: their tickets go to its entry column. */
const dropped = computed(() => {
  const next = templateWorkflow(template.value)
  return props.savedIds.filter((id) => count(id) && !findColumn(next, id))
})

function applyTemplate() {
  const next = templateWorkflow(template.value)
  const added = Object.fromEntries(dropped.value.map((id) => [id, next.entry]))
  moves.value = { ...moves.value, ...added }
  workflow.value = next
  selectedId.value = next.columns[1]?.id ?? next.entry
  templateDialog.value?.close()
}

/** Columns currently in the workflow, as the draggable list's model. */
const order = computed({
  get: () => workflow.value.columns,
  set: (columns) => setColumns(columns),
})
</script>

<template>
  <div class="workflow-editor">
    <div class="toolbar">
      <button type="button" class="btn btn-md" @click="openTemplates">
        {{ $t('workflow.fromTemplate') }}
      </button>
      <button type="button" class="btn btn-md" @click="add">
        <AppIcon name="plus" :size="16" :stroke-width="2" />
        {{ $t('workflow.addColumn') }}
      </button>
    </div>

    <VueDraggable
      v-model="order"
      class="strip"
      :animation="150"
      role="list"
      :aria-label="$t('workflow.columns')"
    >
      <div
        v-for="(column, index) in workflow.columns"
        :key="column.id"
        class="item"
        role="listitem"
      >
        <span v-if="index" class="arrow" aria-hidden="true">
          <AppIcon name="chevron-right" :size="16" :stroke-width="2" />
        </span>
        <button
          type="button"
          class="column-card"
          :aria-pressed="column.id === selectedId"
          @click="selectedId = column.id"
        >
          <span class="card-head">
            <span class="card-title">{{ title(column) }}</span>
            <span class="count">{{ count(column.id) }}</span>
          </span>
          <span v-if="column.id === workflow.entry" class="badge badge-entry">{{
            $t('workflow.entry')
          }}</span>
          <span v-if="column.id === workflow.done" class="badge badge-done">{{
            $t('workflow.done')
          }}</span>
          <span v-if="column.agent" class="agent">
            <span class="dot" :style="dot(column.agent)" aria-hidden="true"></span>
            {{ roleLabel(column.agent) }}
          </span>
          <span v-if="column.agent" class="start" :class="{ auto: column.autoStart }">
            <AppIcon name="bolt" :size="12" :stroke-width="2" />
            {{ column.autoStart ? $t('workflow.autoStart') : $t('workflow.manualStart') }}
          </span>
          <span v-else-if="column.id !== workflow.done" class="muted">{{
            $t('workflow.noAgent')
          }}</span>
          <span class="transitions">
            <span v-if="column.onSuccess">
              ✓
              {{
                $t('workflow.successTo', { column: title(findColumn(workflow, column.onSuccess)!) })
              }}
            </span>
            <span v-if="column.onBlocking">
              ↩
              {{
                $t('workflow.blockingTo', {
                  column: title(findColumn(workflow, column.onBlocking)!),
                })
              }}
            </span>
            <span v-if="column.chat" class="muted">{{ $t('workflow.chatOpen') }}</span>
          </span>
        </button>
      </div>
    </VueDraggable>
    <p class="hint">{{ $t('workflow.dragHint') }}</p>

    <ul v-if="issues.length" class="issues error-text" role="alert">
      <li v-for="issue in issues" :key="issue">{{ issue }}</li>
    </ul>

    <section v-if="selected" class="column-form" :aria-label="title(selected)">
      <div class="grid">
        <div class="field">
          <label :for="`${idPrefix}-col-title`">{{ $t('workflow.name') }}</label>
          <input
            :id="`${idPrefix}-col-title`"
            class="input"
            maxlength="40"
            :value="selected.title"
            :placeholder="columnLabel(undefined, selected.id)"
            @input="patch({ title: ($event.target as HTMLInputElement).value })"
          />
        </div>
        <div class="field">
          <label :for="`${idPrefix}-col-id`">{{ $t('workflow.id') }}</label>
          <input
            :id="`${idPrefix}-col-id`"
            class="input mono"
            :value="selected.id"
            :disabled="saved(selected.id)"
            :aria-invalid="Boolean(idError)"
            @change="setId(($event.target as HTMLInputElement).value.trim())"
          />
          <span class="hint" :class="{ invalid: idError }">{{
            idError ?? (saved(selected.id) ? $t('workflow.idFixed') : $t('workflow.idNew'))
          }}</span>
        </div>
      </div>

      <div class="field">
        <label :for="`${idPrefix}-col-agent`">{{ $t('workflow.agent') }}</label>
        <select
          :id="`${idPrefix}-col-agent`"
          class="input"
          :value="selected.agent ?? ''"
          :disabled="selected.id === workflow.done"
          @change="setAgent(($event.target as HTMLSelectElement).value)"
        >
          <option value="">{{ $t('workflow.noAgentOption') }}</option>
          <option v-for="p in profiles" :key="p.id" :value="p.id">
            {{ profileLabel(p) }} · {{ $t(`agentProfiles.access.${p.access}`) }}
          </option>
        </select>
        <i18n-t keypath="workflow.agentHint" tag="span" class="hint" scope="global">
          <template #settings>
            <RouterLink :to="{ name: 'settings', hash: '#agents' }">{{
              $t('workflow.profilesLink')
            }}</RouterLink>
          </template>
        </i18n-t>
      </div>

      <template v-if="selected.agent">
        <fieldset>
          <legend>{{ $t('workflow.start') }}</legend>
          <div role="group" class="segmented">
            <button
              type="button"
              :aria-pressed="selected.autoStart"
              @click="patch({ autoStart: true })"
            >
              {{ $t('workflow.automatic') }}
            </button>
            <button
              type="button"
              :aria-pressed="!selected.autoStart"
              @click="patch({ autoStart: false })"
            >
              {{ $t('workflow.manual') }}
            </button>
          </div>
          <span class="hint">{{
            selected.autoStart ? $t('workflow.autoHint') : $t('workflow.manualHint')
          }}</span>
        </fieldset>

        <div class="grid">
          <div class="field">
            <label :for="`${idPrefix}-col-success`">{{ $t('workflow.onSuccess') }}</label>
            <select
              :id="`${idPrefix}-col-success`"
              class="input"
              :value="selected.onSuccess ?? ''"
              @change="
                patch({ onSuccess: ($event.target as HTMLSelectElement).value || undefined })
              "
            >
              <option value="">{{ $t('workflow.stay') }}</option>
              <option v-for="c in others" :key="c.id" :value="c.id">
                {{ $t('workflow.moveTo', { column: title(c) }) }}
              </option>
            </select>
          </div>
          <div v-if="profile?.tools.includes('submit_review')" class="field">
            <label :for="`${idPrefix}-col-blocking`">{{ $t('workflow.onBlocking') }}</label>
            <select
              :id="`${idPrefix}-col-blocking`"
              class="input"
              :value="selected.onBlocking ?? ''"
              @change="
                patch({ onBlocking: ($event.target as HTMLSelectElement).value || undefined })
              "
            >
              <option value="">{{ $t('workflow.nothing') }}</option>
              <option v-for="c in others" :key="c.id" :value="c.id">
                {{ $t('workflow.sendBackTo', { column: title(c) }) }}
              </option>
            </select>
            <span class="hint">{{ $t('workflow.onBlockingHint') }}</span>
          </div>
        </div>
      </template>

      <fieldset>
        <legend>{{ $t('workflow.place') }}</legend>
        <label class="check">
          <input
            type="radio"
            :name="`${idPrefix}-place`"
            :checked="place === 'step'"
            :disabled="place !== 'step'"
            @change="setPlace('step')"
          />
          {{ $t('workflow.placeStep') }}
        </label>
        <label class="check">
          <input
            type="radio"
            :name="`${idPrefix}-place`"
            :checked="place === 'entry'"
            :disabled="place === 'done'"
            @change="setPlace('entry')"
          />
          <span>
            {{ $t('workflow.entry') }}
            <span class="hint block">{{ $t('workflow.entryHint') }}</span>
          </span>
        </label>
        <label class="check">
          <input
            type="radio"
            :name="`${idPrefix}-place`"
            :checked="place === 'done'"
            :disabled="place === 'entry'"
            @change="setPlace('done')"
          />
          <span>
            {{ $t('workflow.done') }}
            <span class="hint block">{{ $t('workflow.doneHint') }}</span>
          </span>
        </label>
      </fieldset>

      <label class="check">
        <input
          type="checkbox"
          :checked="selected.chat"
          :disabled="Boolean(selected.agent && selected.autoStart)"
          @change="patch({ chat: ($event.target as HTMLInputElement).checked })"
        />
        <span>
          {{ $t('workflow.chat') }}
          <span class="hint block">{{ $t('workflow.chatHint') }}</span>
        </span>
      </label>

      <div class="remove">
        <button
          type="button"
          class="btn btn-danger btn-md"
          :disabled="!removable"
          @click="askRemove"
        >
          <AppIcon name="trash" :size="16" :stroke-width="2" />
          {{ $t('workflow.remove') }}
        </button>
        <span class="hint">{{
          !removable
            ? $t('workflow.removeLocked')
            : saved(selected.id) && count(selected.id)
              ? $t('workflow.removeTickets', count(selected.id))
              : $t('workflow.removeEmpty')
        }}</span>
      </div>
    </section>

    <BaseDialog
      ref="removeDialog"
      :title="$t('workflow.removeTitle', { column: selected ? title(selected) : '' })"
      :width="520"
      @submit="confirmRemove"
    >
      <p>{{ $t('workflow.removeBody', count(selectedId)) }}</p>
      <fieldset>
        <legend>{{ $t('workflow.removeTarget') }}</legend>
        <div class="targets">
          <label v-for="c in others" :key="c.id" class="choice">
            <input v-model="target" type="radio" :name="`${idPrefix}-target`" :value="c.id" />
            <span class="choice-text">
              <span class="choice-title">{{ title(c) }}</span>
            </span>
          </label>
        </div>
      </fieldset>
      <p v-if="pointing.length" class="notice">
        {{ $t('workflow.removePointing', { columns: pointing.map(title).join(', ') }) }}
      </p>
      <p class="hint">{{ $t('workflow.removeSaved') }}</p>
      <template #actions>
        <button type="submit" class="btn btn-danger-solid">
          {{ $t('workflow.removeConfirm', count(selectedId)) }}
        </button>
      </template>
    </BaseDialog>

    <BaseDialog
      ref="templateDialog"
      :title="$t('workflow.templatesTitle')"
      :width="880"
      @submit="applyTemplate"
    >
      <p class="hint">{{ $t('workflow.templatesHint') }}</p>
      <WorkflowTemplates v-model="template" :name="`${idPrefix}-template`" />
      <p v-if="dropped.length" class="notice">
        {{
          $t('workflow.templateMoves', {
            columns: dropped.map((id) => columnLabel(findColumn(workflow, id), id)).join(', '),
            entry: columnLabel(undefined, templateWorkflow(template).entry),
          })
        }}
      </p>
      <template #actions>
        <button type="submit" class="btn btn-primary">{{ $t('workflow.useTemplate') }}</button>
      </template>
    </BaseDialog>
  </div>
</template>

<style scoped>
.workflow-editor {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.strip {
  display: flex;
  align-items: stretch;
  overflow-x: auto;
  padding: 2px 2px 10px;
}
.item {
  display: flex;
  align-items: stretch;
  flex: none;
}
.arrow {
  display: flex;
  align-items: center;
  width: 22px;
  justify-content: center;
  color: var(--subtle);
}
.column-card {
  width: 176px;
  min-height: 150px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 11px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
  text-align: left;
  cursor: grab;
}
.column-card:hover {
  border-color: var(--border-hover);
}
.column-card[aria-pressed='true'] {
  border: 2px solid var(--accent);
  padding: 10px;
}
.card-head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}
.card-title {
  flex: 1;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.count {
  min-width: 22px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--chip);
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}
.badge {
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
}
.badge-entry {
  background: var(--accent-soft);
  color: var(--accent-strong);
}
.badge-done {
  background: var(--ok-soft);
  color: var(--ok-text);
}
.agent {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 500;
}
.dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 3px;
  flex: none;
}
.start {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--muted);
}
.start.auto {
  color: var(--ok-text);
}
.muted {
  font-size: 12px;
  color: var(--subtle);
}
.transitions {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  margin-top: auto;
  padding-top: 6px;
  border-top: 1px dashed var(--border-soft);
  font-size: 12px;
  color: var(--muted);
}
.issues {
  margin: 0;
  padding-left: 18px;
}
.column-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 16px;
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  background: var(--surface-subtle);
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
}
.hint {
  margin: 0;
  font-size: 12px;
  color: var(--subtle);
}
.hint.invalid {
  color: var(--danger);
}
.hint.block {
  display: block;
}
.check {
  align-items: flex-start;
}
.remove {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border-soft);
}
.targets {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 8px;
}
.notice {
  margin: 0;
  padding: 10px 12px;
  border-radius: var(--radius);
  background: var(--warn-soft);
  color: var(--warn-text);
  font-size: 13px;
}
.btn-danger-solid {
  border-color: transparent;
  background: var(--danger);
  color: var(--on-accent);
  font-weight: 600;
}
.btn-danger-solid:hover {
  background: var(--danger);
  color: var(--on-accent);
  filter: brightness(0.9);
}
</style>
