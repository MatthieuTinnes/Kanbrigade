import {
  FORGE_CLIS,
  HARNESSES,
  type DevToolId,
  type ForgeKind,
  type HarnessId,
} from '@kanbrigade/shared'
import { computed, onMounted, reactive } from 'vue'
import { api } from '@/api/client'
import { devToolItem, forgeCliItem, type TerminalLogin } from '@/lib/tools'
import { useDevToolsStore } from '@/stores/devTools'
import { useForgeClisStore } from '@/stores/forgeClis'
import { useHarnessesStore } from '@/stores/harnesses'

/** Dev tools (mise, Android SDK, Chromium), as `ToolInstallList` props. */
export function useDevToolInstalls() {
  const store = useDevToolsStore()
  onMounted(() => void store.load())
  return reactive({
    items: computed(() => store.list.map(devToolItem)),
    install: (key: string) => store.install(key as DevToolId),
    uninstall: (key: string) => store.uninstall(key as DevToolId),
  })
}

/** `gh` and `glab` with their connection to the forge, as `ToolInstallList` props. */
export function useForgeCliInstalls() {
  const store = useForgeClisStore()
  onMounted(() => {
    void store.load()
    void store.loadTokens()
  })
  return reactive({
    items: computed(() =>
      store.list.map((cli) =>
        forgeCliItem(
          cli,
          store.tokens[cli.forge],
          forgeCliLogin(cli.forge, store.tokens[cli.forge]?.cliHost ?? ''),
        ),
      ),
    ),
    install: (key: string) => store.install(key as ForgeKind),
    uninstall: (key: string) => store.uninstall(key as ForgeKind),
  })
}

/** `auth login` of `gh` or `glab`; the check reloads the forge tokens. */
function forgeCliLogin(forge: ForgeKind, host: string): TerminalLogin {
  const { command } = FORGE_CLIS[forge]
  return {
    title: `Connexion de ${command} à ${host}`,
    hint:
      'Choisissez la connexion par navigateur (code à saisir sur la page ouverte) ou collez un ' +
      'jeton d’accès personnel, puis vérifiez la connexion. En HTTPS, acceptez d’authentifier ' +
      'git : les agents pourront pousser leurs branches. Les identifiants restent sur le ' +
      'serveur, dans le volume de données.',
    path: `/ws/forges/${forge}/login`,
    start: async () => (await api.loginForgeCli(forge)).session,
    async verify() {
      const tokens = await api.forgeTokens(true)
      useForgeClisStore().setTokens(tokens)
      const token = tokens.find((t) => t.forge === forge)
      const ok = token?.cli === 'connected'
      return {
        ok,
        message: `${command} ${ok ? 'est' : 'n’est pas'} connecté à ${token?.cliHost ?? host}`,
      }
    },
  }
}

/** Login command of a harness to its model provider. */
export function harnessLogin(id: HarnessId): TerminalLogin {
  const info = HARNESSES[id]
  return {
    title: `Connexion de ${info.name}`,
    hint:
      `${info.login} Suivez les instructions du terminal (lien à ouvrir, code à saisir), puis ` +
      'vérifiez la connexion. Les identifiants restent sur le serveur, dans le volume de données.',
    path: `/ws/harnesses/${id}/login`,
    start: async () => (await api.loginHarness(id)).session,
    async verify() {
      const result = await useHarnessesStore().check(id, true)
      const count = result.models.length
      const s = count > 1 ? 's' : ''
      return {
        ok: result.authenticated,
        message: result.authenticated
          ? `Connecté · ${count} modèle${s} disponible${s}`
          : (result.error ?? 'Non connecté'),
      }
    },
  }
}
