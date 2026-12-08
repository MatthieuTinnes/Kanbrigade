import { ForgeKind, type ForgeCli, type ForgeTokenStatus } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'
import { Freshness } from '@/lib/freshness'

const cliKey = (cli: ForgeCli) => cli.forge

/** `gh` and `glab` on the server: install and login, with the state of the forge tokens. */
export const useForgeClisStore = defineStore('forgeClis', () => {
  const clis = ref<Partial<Record<ForgeKind, ForgeCli>>>({})
  const tokens = ref<Partial<Record<ForgeKind, ForgeTokenStatus>>>({})
  /** A response computed before a `forgeCli.updated` event must not bring back the older state. */
  const freshness = new Freshness()

  /** In order: GitHub, GitLab. */
  const list = computed(() =>
    ForgeKind.options.map((f) => clis.value[f]).filter((c): c is ForgeCli => Boolean(c)),
  )

  async function load() {
    const mark = freshness.mark()
    for (const cli of await api.listForgeClis()) if (freshness.accept(cli.forge, mark)) set(cli)
  }

  function upsert(cli: ForgeCli) {
    freshness.touch(cli.forge)
    set(cli)
  }

  function set(cli: ForgeCli) {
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
    await freshness.request(() => api.installForgeCli(forge), cliKey, set)
  }

  async function uninstall(forge: ForgeKind) {
    await freshness.request(() => api.uninstallForgeCli(forge), cliKey, set)
  }

  return { clis, tokens, list, load, upsert, loadTokens, setTokens, install, uninstall }
})
