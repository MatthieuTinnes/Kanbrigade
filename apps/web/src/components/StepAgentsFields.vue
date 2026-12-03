<script setup lang="ts">
import {
  AGENT_LABELS,
  type AgentKind,
  type AgentRole,
  type DefaultAgents,
  type Effort,
  type RoleEfforts,
  type RoleModels,
} from '@kanbrigade/shared'
import { onMounted } from 'vue'
import { t } from '@/i18n'
import {
  defaultEffort,
  defaultEffortText,
  defaultModelText,
  profileOf,
  roleLabel,
} from '@/lib/labels'
import { useHarnessesStore } from '@/stores/harnesses'
import { useSettingsStore } from '@/stores/settings'
import EffortSelect from './EffortSelect.vue'

/** Harness, model and effort of each agent profile of a project's workflow (`roles`). */
const props = defineProps<{ idPrefix: string; roles: AgentRole[] }>()
const agents = defineModel<DefaultAgents>('agents', { required: true })
const models = defineModel<RoleModels>('models', { required: true })
const efforts = defineModel<RoleEfforts>('efforts', { required: true })

const settings = useSettingsStore()
const harnesses = useHarnessesStore()

onMounted(() => {
  void settings.ensure()
  void settings.loadModels()
  void harnesses.ensure()
})

/** Harness of the profile in the project: chosen, else the profile's, else the first installed. */
function agentOf(role: AgentRole): AgentKind {
  return agents.value[role] ?? profileOf(role)?.harness ?? harnesses.ready[0] ?? 'claude'
}

/** The chosen model and effort target the previous agent: back to the profile's defaults. */
function setAgent(role: AgentRole, agent: AgentKind) {
  agents.value = { ...agents.value, [role]: agent }
  models.value = { ...models.value, [role]: '' }
  efforts.value = { ...efforts.value, [role]: '' }
}

function setEffort(role: AgentRole, effort: Effort) {
  efforts.value = { ...efforts.value, [role]: effort }
}

function setModel(role: AgentRole, model: string) {
  models.value = { ...models.value, [role]: model }
}

function defaultLabel(role: AgentRole): string {
  const agent = agentOf(role)
  const profile = profileOf(role)
  const forProfile = profile?.model && (profile.harness ?? agent) === agent ? profile.model : ''
  return defaultModelText(
    t('models.appDefault'),
    forProfile || settings.globalModel(agent),
    (value) => settings.modelLabel(agent, value),
  )
}

/** Without the project's own effort: the one this field sets. */
function defaultEffortLabel(role: AgentRole): string {
  return defaultEffortText(t('models.appDefault'), defaultEffort(agentOf(role), role))
}

const id = (role: AgentRole, field: string) => `${props.idPrefix}-${field}-${role}`
</script>

<template>
  <div class="step-fields">
    <div v-for="role in roles" :key="role" class="step-row">
      <span class="step-name">{{ roleLabel(role) }}</span>
      <div class="field">
        <label :for="id(role, 'agent')">{{ $t('models.agent') }}</label>
        <select
          :id="id(role, 'agent')"
          class="input"
          :value="agentOf(role)"
          @change="setAgent(role, ($event.target as HTMLSelectElement).value as AgentKind)"
        >
          <option v-for="kind in harnesses.options(agentOf(role))" :key="kind" :value="kind">
            {{ AGENT_LABELS[kind]
            }}{{ harnesses.ready.includes(kind) ? '' : ` (${$t('models.notInstalled')})` }}
          </option>
        </select>
      </div>
      <div class="field">
        <label :for="id(role, 'model')">{{ $t('models.model') }}</label>
        <!-- Free input when the harness could not give its list. -->
        <input
          v-if="settings.models && !settings.hasModels(agentOf(role))"
          :id="id(role, 'model')"
          class="input mono"
          :value="models[role] ?? ''"
          :placeholder="$t('models.appDefaultLower')"
          @change="setModel(role, ($event.target as HTMLInputElement).value.trim())"
        />
        <select
          v-else
          :id="id(role, 'model')"
          class="input"
          :value="models[role] ?? ''"
          @change="setModel(role, ($event.target as HTMLSelectElement).value)"
        >
          <option value="">{{ defaultLabel(role) }}</option>
          <option
            v-for="model in settings.modelOptions(agentOf(role), models[role] ?? '')"
            :key="model.value"
            :value="model.value"
            :title="model.description"
          >
            {{ model.label }}
          </option>
        </select>
      </div>
      <div class="field">
        <label :for="id(role, 'effort')">{{ $t('models.effort') }}</label>
        <EffortSelect
          :id="id(role, 'effort')"
          :agent="agentOf(role)"
          :model-value="efforts[role] ?? ''"
          :default-label="defaultEffortLabel(role)"
          @update:model-value="setEffort(role, $event)"
        />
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
  grid-template-columns: 64px minmax(0, 1fr) minmax(0, 1.4fr) minmax(0, 1fr);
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
@media (max-width: 640px) {
  .step-row {
    grid-template-columns: 64px minmax(0, 1fr) minmax(0, 1fr);
  }
  .step-row > .field:last-child {
    grid-column: 2 / -1;
  }
}
@media (max-width: 480px) {
  .step-row {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
  .step-row > .field:last-child {
    grid-column: 1 / -1;
  }
  .step-name {
    grid-column: 1 / -1;
    padding-bottom: 0;
  }
}
</style>
