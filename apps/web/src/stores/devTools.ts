import { DevToolId, type DevTool } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'
import { Freshness } from '@/lib/freshness'

const toolKey = (tool: DevTool) => tool.id

/** Dev tools on the server (mise, Android SDK, Chromium): installed on demand. */
export const useDevToolsStore = defineStore('devTools', () => {
  const tools = ref<Partial<Record<DevToolId, DevTool>>>({})
  /** A response computed before a `devTool.updated` event must not bring back the older state. */
  const freshness = new Freshness()

  const list = computed(() =>
    DevToolId.options.map((id) => tools.value[id]).filter((t): t is DevTool => Boolean(t)),
  )

  async function load() {
    const mark = freshness.mark()
    for (const tool of await api.listDevTools()) if (freshness.accept(tool.id, mark)) set(tool)
  }

  function upsert(tool: DevTool) {
    freshness.touch(tool.id)
    set(tool)
  }

  function set(tool: DevTool) {
    tools.value[tool.id] = tool
  }

  async function install(id: DevToolId) {
    await freshness.request(() => api.installDevTool(id), toolKey, set)
  }

  async function uninstall(id: DevToolId) {
    await freshness.request(() => api.uninstallDevTool(id), toolKey, set)
  }

  /** Removes the tool versions of mise no checkout uses anymore. */
  async function pruneMise() {
    await freshness.request(() => api.pruneMiseVersions(), toolKey, set)
  }

  return { tools, list, load, upsert, install, uninstall, pruneMise }
})
