<script setup lang="ts">
import type { AutomationExecution } from '@kanbrigade/shared'
import { ref } from 'vue'
import ProjectBadge from './ProjectBadge.vue'
import { useNow } from '@/composables/useNow'
import { STATE_CHIPS, stateLabel, targetLabel } from '@/lib/automations'
import { errorText } from '@/lib/errors'
import { timeAgo } from '@/lib/format'
import { useAutomationsStore } from '@/stores/automations'
import type { ExecutionAction } from '@/api/client'

/** An execution that waits or is at work, with what the user can do about it. */
const props = defineProps<{ execution: AutomationExecution; showProject?: boolean }>()

const now = useNow()
const automations = useAutomationsStore()
const busy = ref(false)
const error = ref<string>()

async function act(action: ExecutionAction) {
  busy.value = true
  error.value = undefined
  try {
    await automations.act(props.execution, action)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <article class="card execution" :aria-label="execution.title">
    <div class="head">
      <RouterLink
        :to="{
          name: 'execution',
          params: { projectId: execution.projectId, executionId: execution.id },
        }"
        class="title"
      >
        {{ execution.title }}
      </RouterLink>
      <span class="chip" :class="STATE_CHIPS[execution.state]">
        {{ stateLabel(execution.state) }}
      </span>
    </div>
    <div class="meta">
      <template v-if="showProject">
        <ProjectBadge :project-id="execution.projectId" tag />
        <span aria-hidden="true">·</span>
      </template>
      <template v-if="execution.target">
        <a :href="execution.url" target="_blank" rel="noopener" class="mono">
          {{ targetLabel(execution.target) }}
        </a>
        <span aria-hidden="true">·</span>
      </template>
      <span>{{ execution.automationName }}</span>
      <span aria-hidden="true">·</span>
      <span>{{ timeAgo(execution.updatedAt, now) }}</span>
    </div>
    <p v-if="execution.reason" class="reason">{{ errorText(execution.reason) }}</p>
    <p v-if="error" class="error-text reason" role="alert">{{ error }}</p>
    <div class="buttons">
      <template v-if="execution.state === 'approval'">
        <button
          class="btn btn-sm btn-primary"
          :disabled="busy || automations.isOff(execution.projectId)"
          @click="act('approve')"
        >
          {{ $t('automations.actions.approve') }}
        </button>
        <button class="btn btn-sm" :disabled="busy" @click="act('reject')">
          {{ $t('automations.actions.reject') }}
        </button>
      </template>
      <RouterLink
        v-else-if="execution.state === 'question' && execution.runId"
        :to="{ name: 'run', params: { runId: execution.runId } }"
        class="btn btn-sm btn-primary"
      >
        {{ $t('automations.actions.answer') }}
      </RouterLink>
      <button v-else class="btn btn-sm" :disabled="busy" @click="act('stop')">
        {{ $t('automations.actions.stop') }}
      </button>
    </div>
  </article>
</template>

<style scoped>
.execution {
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  color: var(--text);
}
.meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12px;
  color: var(--subtle);
}
.reason {
  margin: 0;
  font-size: 13px;
  color: var(--muted);
}
.reason.error-text {
  color: var(--danger);
}
.buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
