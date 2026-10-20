import type { AgentCliStatus, PublicSettings, UpdateSettingsBody } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'

export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<PublicSettings>()
  const agents = ref<AgentCliStatus[]>([])

  async function load() {
    ;[settings.value, agents.value] = await Promise.all([api.getSettings(), api.agentStatus()])
  }

  /** Réglages seuls (sans tester les CLI des agents), s'ils ne sont pas encore chargés. */
  async function ensure() {
    settings.value ??= await api.getSettings()
    return settings.value
  }

  /** Origine à mettre dans les liens ouverts depuis le téléphone (QR code de l'APK). */
  const publicOrigin = computed(
    () => settings.value?.publicUrl.trim().replace(/\/+$/, '') || location.origin,
  )

  async function save(patch: UpdateSettingsBody) {
    settings.value = await api.updateSettings(patch)
  }

  return { settings, agents, publicOrigin, load, ensure, save }
})
