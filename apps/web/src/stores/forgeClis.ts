import { ForgeKind, type ForgeCli, type ForgeTokenStatus } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'

/** `gh` and `glab` on the server: install and login, with the state of the forge tokens. */
export const useForgeClisStore = defineStore('forgeClis', () => {
  const clis = ref<Partial<Record<ForgeKind, ForgeCli>>>({})
  const tokens = ref<Partial<Record<ForgeKind, ForgeTokenStatus>>>({})

  /** In order: GitHub, GitLab. */
  const list = computed(() =>
    ForgeKind.options.map((f) => clis.value[f]).filter((c): c is ForgeCli => Boolean(c)),
  )

  async function load() {
    for (const cli of await api.listForgeClis()) upsert(cli)
  }

  function upsert(cli: ForgeCli) {
    const previous = clis.value[cli.forge]
    clis.value[cli.forge] = cli
    // Freshly installed or uninstalled: its login state has changed.
    if (previous && previous.status !== cli.status) void loadTokens(true)
  }

  /** `force`: reloads the gh and glab tokens, after a login. */
  async function loadTokens(force = false) {
    setTokens(await api.forgeTokens(force).catch(() => []))
  }

  function setTokens(list: ForgeTokenStatus[]) {
    tokens.value = Object.fromEntries(list.map((t) => [t.forge, t]))
  }

  async function install(forge: ForgeKind) {
    upsert(await api.installForgeCli(forge))
  }

  async function uninstall(forge: ForgeKind) {
    upsert(await api.uninstallForgeCli(forge))
  }

  return { clis, tokens, list, load, upsert, loadTokens, setTokens, install, uninstall }
})
