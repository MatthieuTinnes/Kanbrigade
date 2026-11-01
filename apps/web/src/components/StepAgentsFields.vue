<script setup lang="ts">
import {
  AGENT_LABELS,
  AgentRole as AgentRoles,
  type AgentKind,
  type AgentRole,
  type DefaultAgents,
  type RoleModels,
} from '@kanbrigade/shared'
import { onMounted } from 'vue'
import { t } from '@/i18n'
import { roleLabel } from '@/lib/labels'
import { useHarnessesStore } from '@/stores/harnesses'
import { useSettingsStore } from '@/stores/settings'

/** Agent and model of each step of a project. */
const props = defineProps<{ idPrefix: string }>()
const agents = defineModel<DefaultAgents>('agents', { required: true })
const models = defineModel<RoleModels>('models', { required: true })

const settings = useSettingsStore()
const harnesses = useHarnessesStore()

onMounted(() => {
  void settings.ensure()
  void settings.loadModels()
  void harnesses.ensure()
})

/** The chosen model targets the previous agent: back to the application's default. */
function setAgent(role: AgentRole, agent: AgentKind) {
  agents.value = { ...agents.value, [role]: agent }
  models.value = { ...models.value, [role]: '' }
}

function setModel(role: AgentRole, model: string) {
  models.value = { ...models.value, [role]: model }
}

function defaultLabel(role: AgentRole): string {
  const agent = agents.value[role]
  const global = settings.globalModel(agent)
  const model = global ? settings.modelLabel(agent, global) : t('models.harness')
  return `${t('models.appDefault')} · ${model}`
}

const id = (role: AgentRole, field: string) => `${props.idPrefix}-${field}-${role}`
</script>

<template>
  <div class="step-fields">
    <div v-for="role in AgentRoles.options" :key="role" class="step-row">
      <span class="step-name">{{ roleLabel(role) }}</span>
      <div class="field">
        <label :for="id(role, 'agent')">{{ $t('models.agent') }}</label>
        <select
          :id="id(role, 'agent')"
          class="input"
          :value="agents[role]"
          @change="setAgent(role, ($event.target as HTMLSelectElement).value as AgentKind)"
        >
          <option v-for="kind in harnesses.options(agents[role])" :key="kind" :value="kind">
            {{ AGENT_LABELS[kind]
            }}{{ harnesses.ready.includes(kind) ? '' : ` (${$t('models.notInstalled')})` }}
          </option>
        </select>
      </div>
      <div class="field">
        <label :for="id(role, 'model')">{{ $t('models.model') }}</label>
        <!-- Free input when the harness could not give its list. -->
        <input
          v-if="settings.models && !settings.hasModels(agents[role])"
          :id="id(role, 'model')"
          class="input mono"
          :value="models[role]"
          :placeholder="$t('models.appDefaultLower')"
          @change="setModel(role, ($event.target as HTMLInputElement).value.trim())"
        />
        <select
          v-else
          :id="id(role, 'model')"
          class="input"
          :value="models[role]"
          @change="setModel(role, ($event.target as HTMLSelectElement).value)"
        >
          <option value="">{{ defaultLabel(role) }}</option>
          <option
            v-for="model in settings.modelOptions(agents[role], models[role])"
            :key="model.value"
            :value="model.value"
            :title="model.description"
          >
            {{ model.label }}
          </option>
        </select>
      </div>
    </div>
  </div>
</template>

<style scoped>
.step-fields {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.step-row {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr) minmax(0, 1.4fr);
  align-items: end;
  gap: 10px;
}
.step-name {
  padding-bottom: 10px;
  font-size: 13px;
  font-weight: 500;
}
.step-row label {
  font-size: 13px;
}
@media (max-width: 480px) {
  .step-row {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
  .step-name {
    grid-column: 1 / -1;
    padding-bottom: 0;
  }
}
</style>
