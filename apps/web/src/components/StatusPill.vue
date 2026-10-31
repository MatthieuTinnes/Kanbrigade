<script setup lang="ts">
import { DEFAULT_COLUMNS, type ColumnId } from '@kanbrigade/shared'
import { columnTitle } from '@/lib/labels'
import AppIcon from './AppIcon.vue'

/** Column of a ticket, as a pill with a select. */
defineProps<{ modelValue: ColumnId }>()
const emit = defineEmits<{ 'update:modelValue': [status: ColumnId] }>()

const STATUS_DOTS: Record<ColumnId, string> = {
  backlog: 'var(--status-backlog)',
  spec: 'var(--accent)',
  ready: 'var(--status-ready)',
  dev: 'var(--ok)',
  review: 'var(--warn)',
  done: 'var(--subtle)',
}
</script>

<template>
  <label class="status-pill">
    <span class="dot" :style="{ color: STATUS_DOTS[modelValue] }"></span>
    <span class="visually-hidden">{{ $t('statusPill.column') }}</span>
    <select
      :value="modelValue"
      @change="emit('update:modelValue', ($event.target as HTMLSelectElement).value as ColumnId)"
    >
      <option v-for="column in DEFAULT_COLUMNS" :key="column.id" :value="column.id">
        {{ columnTitle(column.id) }}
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
