<script setup lang="ts">
import {
  ANDROID_SDK_LICENSE_URL,
  CommitFormat,
  DEFAULT_GIT_LANGUAGE,
  GIT_LANGUAGE_SUGGESTIONS,
  HARNESSES,
  Locale,
  LOCALE_LABELS,
  type ForgeTokenStatus,
  type Effort,
  type HarnessId,
  type PublicSettings,
} from '@kanbrigade/shared'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, toRaw, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AgentProfilesEditor from '@/components/AgentProfilesEditor.vue'
import AppIcon from '@/components/AppIcon.vue'
import EffortSelect from '@/components/EffortSelect.vue'
import McpServersFields from '@/components/McpServersFields.vue'
import NotificationWebhooks from '@/components/NotificationWebhooks.vue'
import PushDevices from '@/components/PushDevices.vue'
import SkillLibrary from '@/components/SkillLibrary.vue'
import ToolInstallList from '@/components/ToolInstallList.vue'
import { currentLocale } from '@/i18n'
import { commitFormatLabel } from '@/lib/labels'
import { THEME_PREFERENCES, themeLabel } from '@/lib/theme'
import { useAuthStore } from '@/stores/auth'
import { useForgeClisStore } from '@/stores/forgeClis'
import { useHarnessesStore } from '@/stores/harnesses'
import { useSettingsStore } from '@/stores/settings'
import { useTheme } from '@/composables/useTheme'
import {
  useDevToolInstalls,
  useForgeCliInstalls,
  useHarnessInstalls,
} from '@/composables/useToolInstalls'
import { errorText } from '@/lib/errors'

const store = useSettingsStore()
const auth = useAuthStore()
const { t } = useI18n()
const theme = useTheme()
const harnesses = useHarnessesStore()
const harnessInstalls = useHarnessInstalls()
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
    // Changed elsewhere (by the chat agent, say) while being edited: the edits stay.
    const editing = form.value !== undefined && JSON.stringify(form.value) !== original.value
    const previous = original.value ? (JSON.parse(original.value) as PublicSettings) : undefined
    original.value = JSON.stringify(settings)
    if (!keepForm && !editing) form.value = structuredClone(toRaw(settings))
    else if (form.value && previous) {
      // The commit identity filled by the server from the forge account (after a token check)
      // replaces the fields left untouched, so that saving the form doesn't clear it.
      for (const key of ['userName', 'userEmail'] as const) {
        if (form.value.git[key] === previous.git[key]) form.value.git[key] = settings.git[key]
      }
    }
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

// Installed or updated: new models may be offered.
watch(
  () => harnesses.ready.join(),
  () => void store.loadModels(true),
)

function setModel(id: HarnessId, value: string) {
  if (!form.value) return
  // Drop the key for the default model, so that picking it back leaves the form unchanged.
  const models = { ...form.value.harnessModels }
  if (value) models[id] = value
  else delete models[id]
  form.value.harnessModels = models
}

function setEffort(id: HarnessId, value: Effort) {
  if (!form.value) return
  // Same as the model: no key for the default.
  const efforts = { ...form.value.harnessEfforts }
  if (value) efforts[id] = value
  else delete efforts[id]
  form.value.harnessEfforts = efforts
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
  if (!status.ok) return status.error && errorText(status.error)
  const source = status.source ? ` (${t(`settings.tokenSource.${status.source}`)})` : ''
  return t('settings.tokenValid', { login: status.login, source })
}

/** MCP servers already saved: their name is locked. */
const savedMcpNames = computed(() => store.settings?.mcpServers.map((s) => s.name) ?? [])

const NOTIFY_KEYS = [
  'question',
  'apk',
  'pr',
  'ciFailed',
  'review',
  'ticketMoved',
  'automation',
] as const

/** Agent profiles already saved: their id is locked. */
const savedProfileIds = computed(() => store.settings?.agentProfiles.map((p) => p.id) ?? [])

async function logout() {
  try {
    await auth.logout()
  } catch (e) {
    error.value = (e as Error).message
  }
}
</script>

<template>
  <div>
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope">{{ $t('sidebar.app') }}</span>
      </nav>
      <div class="row">
        <h1>{{ $t('nav.settings') }}</h1>
        <RouterLink
          v-if="auth.isAdmin"
          :to="{ name: 'system' }"
          class="btn btn-ghost btn-sm system-link"
        >
          <AppIcon name="server" :size="16" />{{ $t('sidebar.systemTitle') }}
        </RouterLink>
        <RouterLink
          v-if="auth.isAdmin && auth.multiUser"
          :to="{ name: 'users' }"
          class="btn btn-ghost btn-sm system-link"
        >
          <AppIcon name="users" :size="16" />{{ $t('sidebar.usersTitle') }}
        </RouterLink>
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
        <a href="#web-address">{{ $t('settings.webAddress') }}</a>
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
          <ToolInstallList v-bind="harnessInstalls" manage @connected="store.loadModels(true)" />
          <div class="grid">
            <div class="field">
              <label for="par">{{ $t('settings.parallelism') }}</label>
              <input
                id="par"
                v-model.number="form.parallelism"
                :disabled="!auth.isAdmin"
                class="input"
                type="number"
                min="1"
                max="16"
              />
              <span v-if="!auth.isAdmin" class="status neutral">{{
                $t('settings.instanceHint')
              }}</span>
            </div>
            <div v-if="auth.multiUser" class="field">
              <label for="per-user">{{ $t('settings.maxRunsPerUser') }}</label>
              <input
                id="per-user"
                v-model.number="form.maxRunsPerUser"
                :disabled="!auth.isAdmin"
                class="input"
                type="number"
                min="0"
                max="16"
              />
              <span class="status neutral">{{ $t('settings.maxRunsPerUserHint') }}</span>
            </div>
            <div class="field">
              <label for="iso">{{ $t('settings.isolation') }}</label>
              <select id="iso" class="input">
                <option>{{ $t('settings.worktree') }}</option>
                <option disabled>{{ $t('settings.container') }}</option>
              </select>
            </div>
            <template v-for="id in harnesses.ready" :key="id">
              <div class="field">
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
              <div class="field">
                <label :for="`${id}-effort`">{{
                  $t('settings.effort', { harness: HARNESSES[id].label })
                }}</label>
                <EffortSelect
                  :id="`${id}-effort`"
                  :agent="id"
                  :model-value="form.harnessEfforts[id] ?? ''"
                  :default-label="$t('runs.defaultModel')"
                  @update:model-value="setEffort(id, $event)"
                />
              </div>
            </template>
          </div>
        </section>

        <section id="agents" class="card panel">
          <h2>{{ $t('projectSettings.agents') }}</h2>
          <p class="hint">{{ $t('settings.agentsHint') }}</p>
          <AgentProfilesEditor v-model="form.agentProfiles" :saved-ids="savedProfileIds" />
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
              <select
                id="poll"
                v-model.number="form.ciPollMinutes"
                class="input"
                :disabled="!auth.isAdmin"
              >
                <option :value="2">{{ $t('settings.everyMinutes', { n: 2 }) }}</option>
                <option :value="5">{{ $t('settings.everyMinutes', { n: 5 }) }}</option>
                <option :value="15">{{ $t('settings.everyMinutes', { n: 15 }) }}</option>
              </select>
              <span v-if="!auth.isAdmin" class="status neutral">{{
                $t('settings.instanceHint')
              }}</span>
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
                :placeholder="DEFAULT_GIT_LANGUAGE[currentLocale()]"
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

        <section id="web-address" class="card panel">
          <h2>{{ $t('settings.webAddress') }}</h2>
          <div class="field">
            <label for="public-url">{{ $t('settings.publicUrl') }}</label>
            <input
              id="public-url"
              v-model="form.publicUrl"
              :disabled="!auth.isAdmin"
              class="input mono"
              type="url"
              placeholder="http://192.168.1.20:3000"
            />
            <span class="status neutral">{{ $t('settings.publicUrlHint') }}</span>
            <span v-if="!auth.isAdmin" class="status neutral">{{
              $t('settings.instanceHint')
            }}</span>
          </div>
          <p class="hint">{{ $t('settings.pwaHint') }}</p>
        </section>

        <section id="notif" class="card panel">
          <h2>{{ $t('settings.notifications') }}</h2>
          <PushDevices />
          <NotificationWebhooks />
          <fieldset>
            <legend>{{ $t('settings.notifyWhen') }}</legend>
            <label v-for="key in NOTIFY_KEYS" :key="key" class="check">
              <input v-model="form.notifyOn[key]" type="checkbox" />
              {{ $t(`settings.notify.${key}`) }}
            </label>
          </fieldset>
          <p class="hint">{{ $t('settings.notifyHint') }}</p>
        </section>

        <section id="access" class="card panel">
          <h2>{{ $t('settings.access') }}</h2>
          <template v-if="auth.multiUser && auth.user">
            <p>
              <i18n-t keypath="settings.signedInAs" tag="span">
                <template #name>
                  <strong>{{ auth.user.name }}</strong>
                </template>
                <template #login>
                  <span class="mono">{{ auth.user.login }}</span>
                </template>
              </i18n-t>
              <span class="chip chip-info role">{{ $t(`settings.roles.${auth.user.role}`) }}</span>
            </p>
            <p class="hint">{{ $t('settings.ssoHint') }}</p>
            <div>
              <button type="button" class="btn" @click="logout">
                {{ $t('settings.logout') }}
              </button>
            </div>
          </template>
          <p v-else class="hint">{{ $t('settings.singleUserHint') }}</p>
        </section>
      </div>
    </form>
    <p v-else class="empty">{{ $t('common.loading') }}</p>
  </div>
</template>

<style scoped>
.role {
  margin-left: 8px;
}
.page-header .error-text {
  margin: 0;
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
