import {
  FORGE_CLIS,
  HARNESSES,
  type DevToolId,
  type ForgeKind,
  type HarnessId,
} from '@kanbrigade/shared'
import { computed, onMounted, reactive } from 'vue'
import { api } from '@/api/client'
import { t } from '@/i18n'
import { harnessLoginHint } from '@/lib/labels'
import { devToolItem, forgeCliItem, harnessItem, type TerminalLogin } from '@/lib/tools'
import { useDevToolsStore } from '@/stores/devTools'
import { useForgeClisStore } from '@/stores/forgeClis'
import { useHarnessesStore } from '@/stores/harnesses'

/** Harnesses with their login to the provider, as `ToolInstallList` props (loaded by the page). */
export function useHarnessInstalls() {
  const store = useHarnessesStore()
  return reactive({
    items: computed(() =>
      store.list.map((harness) =>
        harnessItem(harness, store.checks[harness.id], harnessLogin(harness.id)),
      ),
    ),
    install: (key: string) => store.install(key as HarnessId),
    uninstall: (key: string) => store.uninstall(key as HarnessId),
  })
}

/** Dev tools (mise, Android SDK, Chromium), as `ToolInstallList` props. */
export function useDevToolInstalls() {
  const store = useDevToolsStore()
  onMounted(() => void store.load())
  return reactive({
    items: computed(() =>
      store.list.map((tool) => ({
        ...devToolItem(tool),
        // Its tool versions are what grows.
        actions:
          tool.id === 'mise' && tool.status === 'ready'
            ? [{ label: t('devTools.prune'), hint: t('devTools.pruneHint'), run: store.pruneMise }]
            : undefined,
      })),
    ),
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
    title: t('login.forgeTitle', { command, host }),
    hint: t('login.forgeHint'),
    path: `/ws/forges/${forge}/login`,
    start: async () => (await api.loginForgeCli(forge)).session,
    async verify() {
      const tokens = await api.forgeTokens(true)
      useForgeClisStore().setTokens(tokens)
      const token = tokens.find((candidate) => candidate.forge === forge)
      const ok = token?.cli === 'connected'
      const params = { command, host: token?.cliHost ?? host }
      return {
        ok,
        message: ok ? t('login.forgeConnected', params) : t('login.forgeNotConnected', params),
      }
    },
  }
}

/** Login command of a harness to its model provider. */
export function harnessLogin(id: HarnessId): TerminalLogin {
  const info = HARNESSES[id]
  return {
    title: t('login.harnessTitle', { name: info.name }),
    hint: `${harnessLoginHint(id)} ${t('login.harnessHint')}`,
    path: `/ws/harnesses/${id}/login`,
    start: async () => (await api.loginHarness(id)).session,
    async verify() {
      const result = await useHarnessesStore().check(id, true)
      return {
        ok: result.authenticated,
        message: result.authenticated
          ? `${t('login.connected')} · ${t('login.models', result.models.length)}`
          : (result.error ?? t('login.notConnected')),
      }
    },
  }
}
