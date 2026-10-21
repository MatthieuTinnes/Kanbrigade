<script setup lang="ts">
import {
  AGENT_LABELS,
  ROLE_LABELS,
  type AgentKind,
  type AgentRole,
  type DefaultAgents,
  type RoleModels,
} from '@kanbrigade/shared'
import { onMounted } from 'vue'
import { useHarnessesStore } from '@/stores/harnesses'
import { useSettingsStore } from '@/stores/settings'

/** Agent et modèle de chaque étape d'un projet. */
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

/** Le modèle choisi vise l'agent précédent : on revient au défaut de l'application. */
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
  return `Défaut de l’application · ${global ? settings.modelLabel(agent, global) : 'harnais'}`
}

const id = (role: AgentRole, field: string) => `${props.idPrefix}-${field}-${role}`
</script>

<template>
  <div class="step-fields">
    <div v-for="(label, role) in ROLE_LABELS" :key="role" class="step-row">
      <span class="step-name">{{ label }}</span>
      <div class="field">
        <label :for="id(role, 'agent')">Agent</label>
        <select
          :id="id(role, 'agent')"
          class="input"
          :value="agents[role]"
          @change="setAgent(role, ($event.target as HTMLSelectElement).value as AgentKind)"
        >
          <option v-for="kind in harnesses.options(agents[role])" :key="kind" :value="kind">
            {{ AGENT_LABELS[kind] }}{{ harnesses.ready.includes(kind) ? '' : ' (non installé)' }}
          </option>
        </select>
      </div>
      <div class="field">
        <label :for="id(role, 'model')">Modèle</label>
        <!-- Saisie libre si le harnais n'a pas pu fournir sa liste. -->
        <input
          v-if="settings.models && !settings.hasModels(agents[role])"
          :id="id(role, 'model')"
          class="input mono"
          :value="models[role]"
          placeholder="défaut de l’application"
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
