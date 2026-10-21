import type {
  AgentCliStatus,
  AgentKind,
  AgentModel,
  AgentModels,
  PublicSettings,
  UpdateSettingsBody,
} from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'

export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<PublicSettings>()
  const agents = ref<AgentCliStatus[]>([])
  /** Modèles proposés par les CLI ; listes vides si un CLI n'a pas répondu. */
  const models = ref<AgentModels>()

  async function load() {
    ;[settings.value, agents.value] = await Promise.all([api.getSettings(), api.agentStatus()])
  }

  /** Réglages seuls (sans tester les CLI des agents), s'ils ne sont pas encore chargés. */
  async function ensure() {
    settings.value ??= await api.getSettings()
    return settings.value
  }

  async function loadModels() {
    models.value ??= await api.agentModels().catch(() => ({ claude: [], codex: [] }))
  }

  /** Modèle réglé pour l'agent au niveau de l'application ; vide : le défaut du CLI. */
  function globalModel(agent: AgentKind): string {
    return (agent === 'claude' ? settings.value?.claudeModel : settings.value?.codexModel) ?? ''
  }

  /** Modèles du CLI, plus `current` s'il n'en fait pas partie (pour ne pas le perdre). */
  function modelOptions(agent: AgentKind, current: string): AgentModel[] {
    const list = models.value?.[agent] ?? []
    if (!current || list.some((m) => m.value === current)) return list
    return [...list, { value: current, label: current }]
  }

  function modelLabel(agent: AgentKind, value: string): string {
    return models.value?.[agent].find((m) => m.value === value)?.label ?? value
  }

  /** Origine à mettre dans les liens ouverts depuis le téléphone (QR code de l'APK). */
  const publicOrigin = computed(
    () => settings.value?.publicUrl.trim().replace(/\/+$/, '') || location.origin,
  )

  async function save(patch: UpdateSettingsBody) {
    settings.value = await api.updateSettings(patch)
  }

  return {
    settings,
    agents,
    models,
    publicOrigin,
    load,
    ensure,
    save,
    loadModels,
    globalModel,
    modelOptions,
    modelLabel,
  }
})
