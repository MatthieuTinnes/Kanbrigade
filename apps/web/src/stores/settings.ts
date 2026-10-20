import type { AgentCliStatus, PublicSettings, UpdateSettingsBody } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '@/api/client'

export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<PublicSettings>()
  const agents = ref<AgentCliStatus[]>([])

  async function load() {
    ;[settings.value, agents.value] = await Promise.all([api.getSettings(), api.agentStatus()])
  }

  async function save(patch: UpdateSettingsBody) {
    settings.value = await api.updateSettings(patch)
  }

  return { settings, agents, load, save }
})
