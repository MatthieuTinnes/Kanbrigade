import { ForgeKind, type ForgeCli, type ForgeTokenStatus } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'

/** `gh` et `glab` sur le serveur : installation et connexion, avec l'état des jetons des forges. */
export const useForgeClisStore = defineStore('forgeClis', () => {
  const clis = ref<Partial<Record<ForgeKind, ForgeCli>>>({})
  const tokens = ref<Partial<Record<ForgeKind, ForgeTokenStatus>>>({})

  /** Dans l'ordre : GitHub, GitLab. */
  const list = computed(() =>
    ForgeKind.options.map((f) => clis.value[f]).filter((c): c is ForgeCli => Boolean(c)),
  )

  async function load() {
    for (const cli of await api.listForgeClis()) upsert(cli)
  }

  function upsert(cli: ForgeCli) {
    const previous = clis.value[cli.forge]
    clis.value[cli.forge] = cli
    // Fraîchement installé ou désinstallé : son état de connexion a changé.
    if (previous && previous.status !== cli.status) void loadTokens(true)
  }

  /** `force` : relit les jetons de gh et glab, après une connexion. */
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
