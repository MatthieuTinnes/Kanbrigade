<script setup lang="ts">
import { findColumn, type ColumnId, type Workflow } from '@kanbrigade/shared'
import { columnTitle } from '@/lib/labels'
import AppIcon from './AppIcon.vue'

/** Column of a ticket among the workflow's, as a pill with a select. */
const props = defineProps<{ modelValue: ColumnId; workflow: Workflow }>()
const emit = defineEmits<{ 'update:modelValue': [status: ColumnId] }>()

const STATUS_DOTS: Record<string, string> = {
  backlog: 'var(--status-backlog)',
  spec: 'var(--accent)',
  ready: 'var(--status-ready)',
  dev: 'var(--ok)',
  review: 'var(--warn)',
  done: 'var(--subtle)',
}

/** Known columns keep their color; the others: the accent with an agent, grey without. */
function dot(id: ColumnId): string {
  if (STATUS_DOTS[id]) return STATUS_DOTS[id]
  if (id === props.workflow.done) return 'var(--subtle)'
  return findColumn(props.workflow, id)?.agent ? 'var(--accent)' : 'var(--status-backlog)'
}
</script>

<template>
  <label class="status-pill">
    <span class="dot" :style="{ color: dot(modelValue) }"></span>
    <span class="visually-hidden">{{ $t('statusPill.column') }}</span>
    <select
      :value="modelValue"
      @change="emit('update:modelValue', ($event.target as HTMLSelectElement).value as ColumnId)"
    >
      <option v-for="column in workflow.columns" :key="column.id" :value="column.id">
        {{ columnTitle(column.id, workflow) }}
      </option>
    </select>
    <AppIcon name="chevron-down" :size="14" :stroke-width="2" />
  </label>
</template>

<style scoped>
.status-pill {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-subtle);
  font-size: 13px;
  font-weight: 500;
}
.status-pill select {
  appearance: none;
  border: 0;
  background: transparent;
  font-weight: 500;
  padding-right: 2px;
  cursor: pointer;
}
</style>
