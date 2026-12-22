<script setup lang="ts">
import type { Automation } from '@kanbrigade/shared'
import { computed, ref, useTemplateRef } from 'vue'
import ConfirmDialog from './ConfirmDialog.vue'
import { useNow } from '@/composables/useNow'
import { STATE_CHIPS, stateLabel, summary, type FormContext } from '@/lib/automations'
import { errorText } from '@/lib/errors'
import { dateTime, timeAgo } from '@/lib/format'
import { useAutomationsStore } from '@/stores/automations'

const props = defineProps<{ automation: Automation; context: FormContext }>()

const now = useNow()
const automations = useAutomationsStore()
const error = ref<string>()
const sentence = computed(() => summary(props.automation, props.context))
const route = computed(() => ({
  name: 'automation',
  params: { projectId: props.automation.projectId, automationId: props.automation.id },
}))

async function toggle(event: Event) {
  const box = event.target as HTMLInputElement
  error.value = undefined
  try {
    await automations.setEnabled(props.automation.projectId, props.automation.id, box.checked)
  } catch (e) {
    error.value = (e as Error).message
  }
  // What the server kept, whatever was clicked.
  box.checked = props.automation.enabled
}
const deletion = useTemplateRef<InstanceType<typeof ConfirmDialog>>('deletion')
const remove = () => automations.deleteRule(props.automation.projectId, props.automation.id)
</script>

<template>
  <article class="card automation" :aria-label="automation.name">
    <div class="head">
      <RouterLink :to="route" class="name">{{ automation.name }}</RouterLink>
      <label class="check">
        <input
          type="checkbox"
          role="switch"
          :checked="automation.enabled"
          :aria-label="$t('automations.enable', { name: automation.name })"
          @change="toggle"
        />
        {{ automation.enabled ? $t('automations.on') : $t('automations.off') }}
      </label>
    </div>
    <p class="sentence">{{ sentence }}</p>
    <p v-if="automation.problem" class="error-text small">{{ errorText(automation.problem) }}</p>
    <p v-if="error" class="error-text small" role="alert">{{ error }}</p>
    <div class="meta">
      <RouterLink
        v-if="automation.lastExecution"
        :to="{
          name: 'execution',
          params: {
            projectId: automation.projectId,
            executionId: automation.lastExecution.id,
          },
        }"
        class="last"
      >
        <span class="chip" :class="STATE_CHIPS[automation.lastExecution.state]">
          {{ stateLabel(automation.lastExecution.state) }}
        </span>
        {{ timeAgo(automation.lastExecution.at, now) }}
      </RouterLink>
      <span v-else>{{ $t('automations.neverRun') }}</span>
      <span v-if="automation.nextAt">
        {{ $t('automations.nextAt', { date: dateTime(automation.nextAt) }) }}
      </span>
      <div class="buttons">
        <RouterLink :to="route" class="btn btn-sm">{{ $t('common.edit') }}</RouterLink>
        <RouterLink
          :to="{
            name: 'automation-new',
            params: { projectId: automation.projectId },
            query: { from: automation.id },
          }"
          class="btn btn-sm"
        >
          {{ $t('automations.duplicate') }}
        </RouterLink>
        <button class="btn btn-sm btn-danger" @click="deletion?.open()">
          {{ $t('common.delete') }}
        </button>
      </div>
    </div>
    <ConfirmDialog
      ref="deletion"
      :title="$t('automations.deleteTitle', { name: automation.name })"
      :confirm-label="$t('common.delete')"
      :action="remove"
    >
      <p>{{ $t('automations.deleteText') }}</p>
    </ConfirmDialog>
  </article>
</template>

<style scoped>
.automation {
  padding: 14px 18px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.name {
  flex: 1;
  min-width: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
  text-decoration: none;
  overflow-wrap: anywhere;
}
.name:hover {
  text-decoration: underline;
}
.head .check {
  font-size: 13px;
  color: var(--muted);
}
.sentence,
.small {
  margin: 0;
}
.sentence {
  color: var(--muted);
}
.small {
  font-size: 13px;
}
.meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  font-size: 12px;
  color: var(--subtle);
}
.buttons {
  display: flex;
  gap: 8px;
  margin-left: auto;
}
.last {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: inherit;
  text-decoration: none;
}
</style>
