<script setup lang="ts">
import {
  ANDROID_SDK_LICENSE_URL,
  CommitFormat,
  DEFAULT_GIT_SETTINGS,
  DEFAULT_ROLE_PROMPTS,
  GIT_LANGUAGE_SUGGESTIONS,
  HARNESSES,
  Locale,
  LOCALE_LABELS,
  type ForgeTokenStatus,
  type HarnessId,
  type PublicSettings,
} from '@kanbrigade/shared'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, toRaw, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AgentPromptsFields from '@/components/AgentPromptsFields.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import McpServersFields from '@/components/McpServersFields.vue'
import SkillLibrary from '@/components/SkillLibrary.vue'
import TerminalLoginDialog from '@/components/TerminalLoginDialog.vue'
import ToolInstallList from '@/components/ToolInstallList.vue'
import { currentLocale } from '@/i18n'
import {
  commitFormatLabel,
  HARNESS_STATUS_CHIPS,
  harnessDetails,
  harnessStatusLabel,
  harnessUpdatable,
} from '@/lib/labels'
import { THEME_PREFERENCES, themeLabel } from '@/lib/theme'
import { installError } from '@/lib/tools'
import { useForgeClisStore } from '@/stores/forgeClis'
import { useHarnessesStore } from '@/stores/harnesses'
import { useSettingsStore } from '@/stores/settings'
import { useTheme } from '@/composables/useTheme'
import {
  harnessLogin,
  useDevToolInstalls,
  useForgeCliInstalls,
} from '@/composables/useToolInstalls'

const store = useSettingsStore()
const { t } = useI18n()
const theme = useTheme()
const harnesses = useHarnessesStore()
const login = useTemplateRef<InstanceType<typeof TerminalLoginDialog>>('login')
const confirmUninstall = useTemplateRef<InstanceType<typeof ConfirmDialog>>('confirmUninstall')
const harnessErrors = ref<Partial<Record<HarnessId, string>>>({})
const toUninstall = ref<HarnessId>()
const form = ref<PublicSettings>()
const original = ref<string>()
const saving = ref(false)
const saved = ref(false)
const error = ref<string>()
const forgeClis = useForgeClisStore()
const forgeCliInstalls = useForgeCliInstalls()
const devToolInstalls = useDevToolInstalls()
const { tokens } = storeToRefs(forgeClis)

onMounted(async () => {
  void store.load()
  void store.loadModels()
  await harnesses.load()
  // Login of each installed harness (cached for an hour by the server).
  for (const id of harnesses.ready) void harnesses.check(id).catch(() => undefined)
})

/** Saving the language alone keeps the other fields being edited. */
let keepForm = false
watch(
  () => store.settings,
  (settings) => {
    if (!settings) return
    original.value = JSON.stringify(settings)
    if (!keepForm) form.value = structuredClone(toRaw(settings))
  },
  // Sync: runs while `keepForm` is still set.
  { immediate: true, flush: 'sync' },
)

/** The language applies right away, without waiting for the Save button. */
async function changeLanguage(language: Locale) {
  if (form.value) form.value.language = language
  error.value = undefined
  keepForm = true
  try {
    await store.save({ language })
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    keepForm = false
  }
}

// The theme, the language and the harness actions apply at once: they don't make `form` dirty.
const dirty = computed(
  () => original.value !== undefined && JSON.stringify(form.value) !== original.value,
)

watch(dirty, (value) => {
  if (value) saved.value = false
})

function discard() {
  if (store.settings) form.value = structuredClone(toRaw(store.settings))
  error.value = undefined
}

async function harnessAction(id: HarnessId, action: () => Promise<unknown>) {
  delete harnessErrors.value[id]
  try {
    await action()
  } catch (e) {
    harnessErrors.value[id] = (e as Error).message
  }
}

// Installed or updated: new models may be offered.
watch(
  () => harnesses.ready.join(),
  () => void store.loadModels(true),
)

function connection(id: HarnessId): string | undefined {
  const check = harnesses.checks[id]
  if (!check) return undefined
  if (check.authenticated) return t('login.connected').toLowerCase()
  return (check.error ?? t('login.notConnected')).toLowerCase()
}

async function uninstall() {
  if (toUninstall.value) await harnesses.uninstall(toUninstall.value)
}

function setModel(id: HarnessId, value: string) {
  if (!form.value) return
  // Drop the key for the default model, so that picking it back leaves the form unchanged.
  const models = { ...form.value.harnessModels }
  if (value) models[id] = value
  else delete models[id]
  form.value.harnessModels = models
}

async function save() {
  if (!form.value || saving.value) return
  saving.value = true
  error.value = undefined
  try {
    // The watch on store.settings copies the saved settings back and resets `original`.
    await store.save(form.value)
    void forgeClis.loadTokens()
    saved.value = true
    setTimeout(() => (saved.value = false), 2500)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    saving.value = false
  }
}

function tokenLine(status: ForgeTokenStatus | undefined): string | undefined {
  if (!status) return undefined
  if (!status.ok) return status.error
  const source = status.source ? ` (${t(`settings.tokenSource.${status.source}`)})` : ''
  return t('settings.tokenValid', { login: status.login, source })
}

/** MCP servers already saved: their name is locked. */
const savedMcpNames = computed(() => store.settings?.mcpServers.map((s) => s.name) ?? [])

const NOTIFY_KEYS = ['question', 'apk', 'pr', 'ciFailed', 'review', 'ticketMoved'] as const

/** Default role prompts shown in the empty fields, in the active language. */
const defaultPrompts = computed(() => DEFAULT_ROLE_PROMPTS[currentLocale()])
</script>

<template>
  <div>
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope">{{ $t('sidebar.app') }}</span>
      </nav>
      <div class="row">
        <h1>{{ $t('nav.settings') }}</h1>
        <span class="spacer"></span>
        <template v-if="dirty">
          <span class="chip chip-warn" role="status">
            <span class="dot" aria-hidden="true"></span>{{ $t('common.unsaved') }}
          </span>
          <button type="button" class="btn" :disabled="saving" @click="discard">
            {{ $t('common.cancel') }}
          </button>
        </template>
        <span v-else-if="saved" class="ok-text" role="status">{{ $t('settings.saved') }}</span>
        <button
          type="submit"
          form="settings"
          class="btn btn-primary"
          :disabled="saving || !dirty"
          :aria-busy="saving"
        >
          {{ $t('common.save') }}
        </button>
      </div>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    </header>

    <form v-if="form" id="settings" class="page-body" @submit.prevent="save">
      <nav :aria-label="$t('settings.sections')" class="sections">
        <a href="#appearance">{{ $t('settings.appearance') }}</a>
        <a href="#harnesses">{{ $t('settings.harnesses') }}</a>
        <a href="#agents">{{ $t('projectSettings.agents') }}</a>
        <a href="#skills">{{ $t('skills.title') }}</a>
        <a href="#mcp">{{ $t('mcpServers.title') }}</a>
        <a href="#forges">{{ $t('settings.forges') }}</a>
        <a href="#git">{{ $t('projectForm.commits') }}</a>
        <a href="#tools">{{ $t('settings.devTools') }}</a>
        <a href="#mobile">{{ $t('settings.mobile') }}</a>
        <a href="#notif">{{ $t('settings.notifications') }}</a>
        <a href="#access">{{ $t('settings.access') }}</a>
      </nav>

      <div class="panels">
        <section id="appearance" class="card panel">
          <h2>{{ $t('settings.appearance') }}</h2>
          <div class="field language">
            <label for="language">Langue / Language</label>
            <select
              id="language"
              class="input"
              :value="form.language"
              @change="changeLanguage(($event.target as HTMLSelectElement).value as Locale)"
            >
              <option v-for="locale in Locale.options" :key="locale" :value="locale">
                {{ LOCALE_LABELS[locale] }}
              </option>
            </select>
            <span class="hint">{{ $t('settings.languageHint') }}</span>
          </div>
          <div role="group" :aria-label="$t('settings.theme')" class="segmented">
            <button
              v-for="value in THEME_PREFERENCES"
              :key="value"
              type="button"
              :aria-pressed="theme.preference.value === value"
              @click="theme.preference.value = value"
            >
              {{ themeLabel(value) }}
            </button>
          </div>
          <p class="hint">{{ $t('settings.themeHint') }}</p>
        </section>

        <section id="harnesses" class="card panel">
          <h2>{{ $t('settings.harnesses') }}</h2>
          <p class="hint">{{ $t('settings.harnessesHint') }}</p>
          <div v-for="h in harnesses.list" :key="h.id" class="agent">
            <span class="avatar" aria-hidden="true">{{ HARNESSES[h.id].avatar }}</span>
            <div class="agent-text">
              <span class="agent-name">{{ HARNESSES[h.id].name }}</span>
              <span class="hint">
                {{ harnessDetails(h) }}
                <template v-if="connection(h.id)"> · {{ connection(h.id) }}</template>
                <template v-if="harnessUpdatable(h)">
                  · {{ $t('devTools.available', { version: h.targetVersion }) }}</template
                >
              </span>
              <span v-if="installError(h)" class="status bad">{{ installError(h) }}</span>
              <span v-if="harnessErrors[h.id]" class="status bad" role="alert">{{
                harnessErrors[h.id]
              }}</span>
            </div>
            <span class="chip" :class="HARNESS_STATUS_CHIPS[h.status]">
              {{ harnessStatusLabel(h.status) }}
            </span>
            <div class="agent-actions">
              <button
                v-if="h.status === 'absent' || h.status === 'error'"
                type="button"
                class="btn btn-sm btn-primary"
                @click="harnessAction(h.id, () => harnesses.install(h.id))"
              >
                {{ $t('devTools.install') }}
              </button>
              <template v-else-if="h.status === 'ready'">
                <button
                  v-if="harnessUpdatable(h)"
                  type="button"
                  class="btn btn-sm"
                  @click="harnessAction(h.id, () => harnesses.install(h.id))"
                >
                  {{ $t('devTools.update') }}
                </button>
                <button type="button" class="btn btn-sm" @click="login?.open(harnessLogin(h.id))">
                  {{ $t('forgeClis.connect') }}
                </button>
                <button
                  type="button"
                  class="btn btn-sm btn-ghost"
                  @click="((toUninstall = h.id), confirmUninstall?.open())"
                >
                  {{ $t('devTools.uninstall') }}
                </button>
              </template>
            </div>
          </div>
          <div class="grid">
            <div class="field">
              <label for="par">{{ $t('settings.parallelism') }}</label>
              <input
                id="par"
                v-model.number="form.parallelism"
                class="input"
                type="number"
                min="1"
                max="16"
              />
            </div>
            <div class="field">
              <label for="iso">{{ $t('settings.isolation') }}</label>
              <select id="iso" class="input">
                <option>{{ $t('settings.worktree') }}</option>
                <option disabled>{{ $t('settings.container') }}</option>
              </select>
            </div>
            <div v-for="id in harnesses.ready" :key="id" class="field">
              <label :for="`${id}-model`">{{
                $t('settings.model', { harness: HARNESSES[id].label })
              }}</label>
              <!-- Free input when the harness could not give its list. -->
              <input
                v-if="store.models && !store.hasModels(id)"
                :id="`${id}-model`"
                :value="form.harnessModels[id] ?? ''"
                class="input mono"
                :placeholder="$t('settings.defaultLower')"
                @change="setModel(id, ($event.target as HTMLInputElement).value.trim())"
              />
              <select
                v-else
                :id="`${id}-model`"
                :value="form.harnessModels[id] ?? ''"
                class="input"
                @change="setModel(id, ($event.target as HTMLSelectElement).value)"
              >
                <option value="">{{ $t('runs.defaultModel') }}</option>
                <option
                  v-for="model in store.modelOptions(id, form.harnessModels[id] ?? '')"
                  :key="model.value"
                  :value="model.value"
                  :title="model.description"
                >
                  {{ model.label }}
                </option>
              </select>
            </div>
          </div>
          <label class="check">
            <input v-model="form.autoReview" type="checkbox" />
            {{ $t('settings.autoReview') }}
          </label>
          <p class="hint">
            {{ $t('settings.autoReviewHint') }}
          </p>
        </section>

        <section id="agents" class="card panel">
          <h2>{{ $t('projectSettings.agents') }}</h2>
          <p class="hint">{{ $t('settings.agentsHint') }}</p>
          <AgentPromptsFields
            v-model="form.agentPrompts"
            id-prefix="settings"
            :placeholders="defaultPrompts"
          />
        </section>

        <section id="skills" class="card panel">
          <h2>{{ $t('skills.title') }}</h2>
          <i18n-t keypath="skills.hint" tag="p" class="hint" scope="global">
            <template #file><code>SKILL.md</code></template>
          </i18n-t>
          <SkillLibrary />
        </section>

        <section id="mcp" class="card panel">
          <h2>{{ $t('mcpServers.title') }}</h2>
          <p class="hint">{{ $t('mcpServers.settingsHint') }}</p>
          <McpServersFields v-model="form.mcpServers" :saved-names="savedMcpNames" />
        </section>

        <section id="forges" class="card panel">
          <h2>{{ $t('settings.forges') }}</h2>
          <ToolInstallList v-bind="forgeCliInstalls" manage />
          <div class="grid">
            <div class="field">
              <label for="gh">{{ $t('settings.githubToken') }}</label>
              <input
                id="gh"
                v-model="form.githubToken"
                class="input"
                type="password"
                autocomplete="off"
                :placeholder="$t('settings.githubTokenPlaceholder')"
              />
              <span
                v-if="tokenLine(tokens.github)"
                class="status"
                :class="{ bad: !tokens.github?.ok }"
                >{{ tokenLine(tokens.github) }}</span
              >
            </div>
            <div class="field">
              <label for="gl">{{ $t('settings.gitlabUrl') }}</label>
              <input
                id="gl"
                v-model="form.gitlabUrl"
                class="input"
                type="text"
                :placeholder="$t('settings.gitlabUrlPlaceholder')"
              />
            </div>
            <div class="field">
              <label for="glt">{{ $t('settings.gitlabToken') }}</label>
              <input
                id="glt"
                v-model="form.gitlabToken"
                class="input"
                type="password"
                autocomplete="off"
              />
              <span
                v-if="tokens.gitlab?.ok || form.gitlabToken || form.gitlabUrl"
                class="status"
                :class="{ bad: !tokens.gitlab?.ok }"
                >{{ tokenLine(tokens.gitlab) }}</span
              >
            </div>
            <div class="field">
              <label for="poll">{{ $t('settings.ciPoll') }}</label>
              <select id="poll" v-model.number="form.ciPollMinutes" class="input">
                <option :value="2">{{ $t('settings.everyMinutes', { n: 2 }) }}</option>
                <option :value="5">{{ $t('settings.everyMinutes', { n: 5 }) }}</option>
                <option :value="15">{{ $t('settings.everyMinutes', { n: 15 }) }}</option>
              </select>
            </div>
          </div>
          <i18n-t keypath="settings.forgesHint" tag="p" class="hint" scope="global">
            <template #gh><code>gh</code></template>
            <template #glab><code>glab</code></template>
          </i18n-t>
        </section>

        <section id="git" class="card panel">
          <h2>{{ $t('projectForm.commits') }}</h2>
          <div class="grid">
            <div class="field">
              <label for="git-name">{{ $t('projectGit.name') }}</label>
              <input
                id="git-name"
                v-model.trim="form.git.userName"
                class="input"
                type="text"
                autocomplete="off"
                :placeholder="$t('projectGit.serverConfig')"
              />
            </div>
            <div class="field">
              <label for="git-email">{{ $t('projectGit.email') }}</label>
              <input
                id="git-email"
                v-model.trim="form.git.userEmail"
                class="input"
                type="email"
                autocomplete="off"
                :placeholder="$t('projectGit.serverConfig')"
              />
            </div>
            <div class="field">
              <label for="git-format">{{ $t('projectGit.format') }}</label>
              <select id="git-format" v-model="form.git.commitFormat" class="input">
                <option v-for="value in CommitFormat.options" :key="value" :value="value">
                  {{ commitFormatLabel(value) }}
                </option>
              </select>
            </div>
            <div class="field">
              <label for="git-language">{{ $t('projectGit.language') }}</label>
              <input
                id="git-language"
                v-model.trim="form.git.language"
                class="input"
                type="text"
                autocomplete="off"
                list="git-languages"
                :placeholder="DEFAULT_GIT_SETTINGS.language"
              />
              <datalist id="git-languages">
                <option
                  v-for="language in GIT_LANGUAGE_SUGGESTIONS[currentLocale()]"
                  :key="language"
                  :value="language"
                />
              </datalist>
            </div>
          </div>
          <i18n-t keypath="settings.gitHint" tag="p" class="hint" scope="global">
            <template #name><code>user.name</code></template>
            <template #email><code>user.email</code></template>
          </i18n-t>
        </section>

        <section id="tools" class="card panel">
          <h2>{{ $t('settings.devTools') }}</h2>
          <i18n-t keypath="settings.devToolsHint" tag="p" class="hint" scope="global">
            <template #files>
              <code>.nvmrc</code>, <code>.python-version</code>, <code>.tool-versions</code>,
              <code>mise.toml</code>
            </template>
            <template #licenses>
              <a :href="ANDROID_SDK_LICENSE_URL" target="_blank" rel="noopener">{{
                $t('settings.licenses')
              }}</a>
            </template>
          </i18n-t>
          <ToolInstallList v-bind="devToolInstalls" manage />
        </section>

        <section id="mobile" class="card panel">
          <h2>{{ $t('settings.mobile') }}</h2>
          <div class="field">
            <label for="public-url">{{ $t('settings.publicUrl') }}</label>
            <input
              id="public-url"
              v-model="form.publicUrl"
              class="input mono"
              type="url"
              placeholder="http://192.168.1.20:3000"
            />
            <span class="status neutral">{{ $t('settings.publicUrlHint') }}</span>
          </div>
          <p class="hint">{{ $t('settings.pwaHint') }}</p>
        </section>

        <section id="notif" class="card panel">
          <h2>{{ $t('settings.notifications') }}</h2>
          <div class="grid">
            <div class="field">
              <label for="apprise">{{ $t('settings.appriseUrl') }}</label>
              <input
                id="apprise"
                v-model="form.appriseUrl"
                class="input"
                type="url"
                placeholder="http://apprise:8000"
              />
            </div>
            <div class="field">
              <label for="apprise-urls">{{ $t('settings.appriseUrls') }}</label>
              <input
                id="apprise-urls"
                v-model="form.appriseUrls"
                class="input mono"
                type="password"
                autocomplete="off"
                placeholder="ntfy://… tgram://…"
              />
            </div>
            <div class="field">
              <label for="apprise-key">{{ $t('settings.appriseKey') }}</label>
              <input id="apprise-key" v-model="form.appriseKey" class="input mono" type="text" />
            </div>
          </div>
          <p class="hint">{{ $t('settings.appriseHint') }}</p>
          <fieldset>
            <legend>{{ $t('settings.notifyWhen') }}</legend>
            <label v-for="key in NOTIFY_KEYS" :key="key" class="check">
              <input v-model="form.notifyOn[key]" type="checkbox" />
              {{ $t(`settings.notify.${key}`) }}
            </label>
          </fieldset>
        </section>

        <section id="access" class="card panel">
          <h2>{{ $t('settings.access') }}</h2>
          <fieldset>
            <legend>{{ $t('settings.auth') }}</legend>
            <label class="check">
              <input v-model="form.authMode" type="radio" value="password" />
              {{ $t('settings.authPassword') }}
            </label>
            <label class="check">
              <input v-model="form.authMode" type="radio" value="proxy" />
              {{ $t('settings.authProxy') }}
            </label>
          </fieldset>
          <p class="hint">{{ $t('settings.authHint') }}</p>
        </section>
      </div>
    </form>
    <p v-else class="empty">{{ $t('common.loading') }}</p>

    <TerminalLoginDialog ref="login" @connected="store.loadModels(true)" />
    <ConfirmDialog
      ref="confirmUninstall"
      :title="
        $t('settings.uninstallTitle', { name: toUninstall ? HARNESSES[toUninstall].name : '' })
      "
      :confirm-label="$t('devTools.uninstall')"
      :action="uninstall"
    >
      <p>{{ $t('settings.uninstallBody') }}</p>
    </ConfirmDialog>
  </div>
</template>

<style scoped>
.page-header .error-text {
  margin: 0;
}
.agent {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
}
.agent-text {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.agent-name {
  font-weight: 600;
}
.agent-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.avatar {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: var(--chip);
  font-weight: 700;
}
@media (max-width: 560px) {
  .agent {
    flex-wrap: wrap;
  }
  .agent-text {
    flex-basis: calc(100% - 44px);
  }
}
.status {
  font-size: 12px;
  color: var(--ok-text);
}
.status.bad {
  color: var(--danger);
}
.status.neutral {
  color: var(--subtle);
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--subtle);
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 14px;
}
.check {
  min-height: 32px;
}
</style>
