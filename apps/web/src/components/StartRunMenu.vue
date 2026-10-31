<script setup lang="ts">
import {
  AGENT_LABELS,
  AgentRole as AgentRoles,
  type AgentKind,
  type AgentMode,
  type AgentRole,
  type Project,
} from '@kanbrigade/shared'
import { computed, ref, useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'
import { t } from '@/i18n'
import { roleLabel } from '@/lib/labels'
import { useHarnessesStore } from '@/stores/harnesses'
import { useRunsStore } from '@/stores/runs'
import { useSettingsStore } from '@/stores/settings'
import BaseDialog from './BaseDialog.vue'

const props = defineProps<{ project: Project; ticketId: number; defaultRole: AgentRole }>()

const router = useRouter()
const runs = useRunsStore()
const harnesses = useHarnessesStore()
const settings = useSettingsStore()
const dialog = useTemplateRef<InstanceType<typeof BaseDialog>>('dialog')
const role = ref<AgentRole>(props.defaultRole)
const agent = ref<AgentKind>(props.project.defaultAgents[props.defaultRole])
const model = ref('')
const mode = ref<AgentMode>('async')
const instructions = ref('')
const error = ref<string>()
const starting = ref(false)

/** Same rule as the server: the project step's model, then the application's, then the harness's. */
const defaultLabel = computed(() => {
  const forRole =
    props.project.defaultAgents[role.value] === agent.value ? props.project.models[role.value] : ''
  const resolved = forRole || settings.globalModel(agent.value)
  const label = resolved ? settings.modelLabel(agent.value, resolved) : t('models.harness')
  return `${t('common.default')} · ${label}`
})

/** The chosen model targets the previous agent or step: back to the default. */
function resetModel() {
  model.value = ''
}

function open(preset?: { role?: AgentRole; instructions?: string }) {
  role.value = preset?.role ?? props.defaultRole
  agent.value = props.project.defaultAgents[role.value]
  resetModel()
  void settings.ensure()
  void settings.loadModels()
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
      model: model.value || undefined,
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
    :title="$t('startRun.title', { id: ticketId })"
    :error="error"
    @submit="start"
  >
    <div class="grid">
      <div class="field">
        <label for="sr-role">{{ $t('startRun.step') }}</label>
        <select
          id="sr-role"
          v-model="role"
          class="input"
          @change="((agent = project.defaultAgents[role]), resetModel())"
        >
          <option v-for="value in AgentRoles.options" :key="value" :value="value">
            {{ roleLabel(value) }}
          </option>
        </select>
      </div>
      <div class="field">
        <label for="sr-agent">{{ $t('models.agent') }}</label>
        <select id="sr-agent" v-model="agent" class="input" @change="resetModel">
          <option v-for="id in harnesses.options(agent)" :key="id" :value="id">
            {{ AGENT_LABELS[id]
            }}{{ harnesses.ready.includes(id) ? '' : ` (${$t('models.notInstalled')})` }}
          </option>
        </select>
      </div>
      <div class="field">
        <label for="sr-model">{{ $t('models.model') }}</label>
        <!-- Free input when the harness could not give its list. -->
        <input
          v-if="settings.models && !settings.hasModels(agent)"
          id="sr-model"
          v-model.trim="model"
          class="input mono"
          :placeholder="defaultLabel"
        />
        <select v-else id="sr-model" v-model="model" class="input">
          <option value="">{{ defaultLabel }}</option>
          <option
            v-for="option in settings.modelOptions(agent, model)"
            :key="option.value"
            :value="option.value"
            :title="option.description"
          >
            {{ option.label }}
          </option>
        </select>
      </div>
      <div class="field">
        <label for="sr-mode">{{ $t('startRun.mode') }}</label>
        <select id="sr-mode" v-model="mode" class="input">
          <option value="async">{{ $t('startRun.async') }}</option>
          <option value="sync">{{ $t('startRun.sync') }}</option>
        </select>
      </div>
    </div>
    <div class="field">
      <label for="sr-instructions">{{ $t('startRun.instructions') }}</label>
      <textarea id="sr-instructions" v-model="instructions" class="input" rows="3"></textarea>
    </div>
    <template #actions>
      <button type="submit" class="btn btn-primary" :disabled="starting">
        {{ $t('startRun.start') }}
      </button>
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
