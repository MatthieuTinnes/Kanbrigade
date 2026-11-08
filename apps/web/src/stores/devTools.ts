import { DevToolId, type DevTool } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'

/** Dev tools on the server (mise, Android SDK, Chromium): installed on demand. */
export const useDevToolsStore = defineStore('devTools', () => {
  const tools = ref<Partial<Record<DevToolId, DevTool>>>({})

  const list = computed(() =>
    DevToolId.options.map((id) => tools.value[id]).filter((t): t is DevTool => Boolean(t)),
  )

  async function load() {
    for (const tool of await api.listDevTools()) upsert(tool)
  }

  function upsert(tool: DevTool) {
    tools.value[tool.id] = tool
  }

  async function install(id: DevToolId) {
    upsert(await api.installDevTool(id))
  }

  async function uninstall(id: DevToolId) {
    upsert(await api.uninstallDevTool(id))
  }

  /** Removes the tool versions of mise no checkout uses anymore. */
  async function pruneMise() {
    upsert(await api.pruneMiseVersions())
  }

  return { tools, list, load, upsert, install, uninstall, pruneMise }
})
