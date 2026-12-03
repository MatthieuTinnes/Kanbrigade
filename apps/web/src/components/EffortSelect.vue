<script setup lang="ts">
import { HARNESS_EFFORTS, type AgentKind, type Effort } from '@kanbrigade/shared'
import { computed } from 'vue'
import { effortLabel } from '@/lib/labels'

/** Reasoning effort of a harness: its levels, and an empty choice labelled by `defaultLabel`. */
const props = defineProps<{ id: string; agent: AgentKind; defaultLabel: string }>()
const effort = defineModel<Effort>({ required: true })

/** The harness's levels, plus the current one if it is not among them (so as not to lose it). */
const levels = computed(() => {
  const list = HARNESS_EFFORTS[props.agent]
  return effort.value && !list.includes(effort.value) ? [...list, effort.value] : list
})
</script>

<template>
  <select
    :id="id"
    class="input"
    :value="effort"
    @change="effort = ($event.target as HTMLSelectElement).value as Effort"
  >
    <option value="">{{ defaultLabel }}</option>
    <option v-for="level in levels" :key="level" :value="level">{{ effortLabel(level) }}</option>
  </select>
</template>
