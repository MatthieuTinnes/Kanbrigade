<script setup lang="ts">
import {
  AGENT_LABELS,
  ROLE_LABELS,
  type AgentKind,
  type AgentMode,
  type AgentRole,
  type Project,
} from '@kanbrigade/shared'
import { ref, useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'
import { useHarnessesStore } from '@/stores/harnesses'
import { useRunsStore } from '@/stores/runs'
import BaseDialog from './BaseDialog.vue'

const props = defineProps<{ project: Project; ticketId: number; defaultRole: AgentRole }>()

const router = useRouter()
const runs = useRunsStore()
const harnesses = useHarnessesStore()
const dialog = useTemplateRef<InstanceType<typeof BaseDialog>>('dialog')
const role = ref<AgentRole>(props.defaultRole)
const agent = ref<AgentKind>(props.project.defaultAgents[props.defaultRole])
const mode = ref<AgentMode>('async')
const instructions = ref('')
const error = ref<string>()
const starting = ref(false)

function open(preset?: { role?: AgentRole; instructions?: string }) {
  role.value = preset?.role ?? props.defaultRole
  agent.value = props.project.defaultAgents[role.value]
  instructions.value = preset?.instructions ?? ''
  error.value = undefined
  dialog.value?.open()
}

async function start() {
  starting.value = true
  try {
    const run = await runs.start(props.project.id, props.ticketId, {
      role: role.value,
      agent: agent.value,
      mode: mode.value,
      instructions: instructions.value || undefined,
    })
    dialog.value?.close()
    await router.push({ name: 'run', params: { runId: run.id } })
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    starting.value = false
  }
}

defineExpose({ open })
</script>

<template>
  <BaseDialog
    ref="dialog"
    :title="`Lancer un agent sur #${ticketId}`"
    :error="error"
    @submit="start"
  >
    <div class="grid">
      <div class="field">
        <label for="sr-role">Étape</label>
        <select
          id="sr-role"
          v-model="role"
          class="input"
          @change="agent = project.defaultAgents[role]"
        >
          <option v-for="(label, value) in ROLE_LABELS" :key="value" :value="value">
            {{ label }}
          </option>
        </select>
      </div>
      <div class="field">
        <label for="sr-agent">Agent</label>
        <select id="sr-agent" v-model="agent" class="input">
          <option v-for="id in harnesses.options(agent)" :key="id" :value="id">
            {{ AGENT_LABELS[id] }}{{ harnesses.ready.includes(id) ? '' : ' (non installé)' }}
          </option>
        </select>
      </div>
      <div class="field">
        <label for="sr-mode">Mode</label>
        <select id="sr-mode" v-model="mode" class="input">
          <option value="async">Asynchrone</option>
          <option value="sync">Synchrone (terminal)</option>
        </select>
      </div>
    </div>
    <div class="field">
      <label for="sr-instructions">Consigne pour l’agent (facultatif)</label>
      <textarea id="sr-instructions" v-model="instructions" class="input" rows="3"></textarea>
    </div>
    <template #actions>
      <button type="submit" class="btn btn-primary" :disabled="starting">Lancer</button>
    </template>
  </BaseDialog>
</template>

<style scoped>
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 12px;
}
</style>
