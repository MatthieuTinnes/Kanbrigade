<script setup lang="ts">
import type { JournalEntry } from '@kanbrigade/shared'
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import ProjectBadge from './ProjectBadge.vue'
import { useNow } from '@/composables/useNow'
import { entryText, STATE_CHIPS, stateLabel } from '@/lib/automations'
import { timeAgo } from '@/lib/format'
import { useAutomationsStore } from '@/stores/automations'

/** A line of the journal: an event handled, or set aside and why. */
const props = defineProps<{ entry: JournalEntry; showProject?: boolean }>()

const now = useNow()
const router = useRouter()
const automations = useAutomationsStore()
const busy = ref(false)
const error = ref<string>()

const chip = computed(() => {
  const { execution, outcome } = props.entry
  if (execution) return STATE_CHIPS[execution.state]
  return outcome === 'refused' ? 'chip-danger' : 'chip-warn'
})

async function launch() {
  busy.value = true
  error.value = undefined
  try {
    const { projectId, id } = await automations.launchEntry(props.entry)
    await router.push({ name: 'execution', params: { projectId, executionId: id } })
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <li>
    <span class="when">{{ timeAgo(entry.at, now) }}</span>
    <span class="what">
      <RouterLink
        v-if="entry.execution"
        :to="{
          name: 'execution',
          params: { projectId: entry.projectId, executionId: entry.execution.id },
        }"
      >
        {{ entry.title }}
      </RouterLink>
      <a v-else-if="entry.url" :href="entry.url" target="_blank" rel="noopener">
        {{ entry.title }}
      </a>
      <span v-else>{{ entry.title }}</span>
      <span class="details">
        <template v-if="showProject">
          <ProjectBadge :project-id="entry.projectId" tag /> ·
        </template>
        {{ entry.automationName
        }}<template v-if="entryText(entry)"> · {{ entryText(entry) }}</template>
      </span>
      <span v-if="error" class="details error-text" role="alert">{{ error }}</span>
    </span>
    <span class="chip" :class="chip">
      {{
        entry.execution
          ? stateLabel(entry.execution.state)
          : $t(`automations.outcomes.${entry.outcome}`)
      }}
    </span>
    <button
      v-if="entry.launchable"
      class="btn btn-sm"
      :disabled="busy || automations.isOff(entry.projectId)"
      @click="launch"
    >
      {{ $t('automations.preview.launch') }}
    </button>
  </li>
</template>

<style scoped>
li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  padding: 10px 0;
}
li + li {
  border-top: 1px solid var(--border-soft);
}
.when {
  flex: 0 0 90px;
  font-size: 12px;
  color: var(--subtle);
}
.what {
  flex: 1 1 200px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow-wrap: anywhere;
}
.details {
  font-size: 12px;
  color: var(--subtle);
}
.details.error-text {
  color: var(--danger);
}
@media (max-width: 720px) {
  .when {
    flex-basis: 100%;
  }
}
</style>
