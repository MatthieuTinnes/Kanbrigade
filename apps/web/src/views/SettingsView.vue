<script setup lang="ts">
import {
  ANDROID_SDK_LICENSE_URL,
  COMMIT_FORMAT_LABELS,
  DEFAULT_GIT_SETTINGS,
  DEFAULT_ROLE_PROMPTS,
  GIT_LANGUAGE_SUGGESTIONS,
  HARNESSES,
  type ForgeTokenStatus,
  type HarnessId,
  type PublicSettings,
} from '@kanbrigade/shared'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, toRaw, useTemplateRef, watch } from 'vue'
import AgentPromptsFields from '@/components/AgentPromptsFields.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import TerminalLoginDialog from '@/components/TerminalLoginDialog.vue'
import ToolInstallList from '@/components/ToolInstallList.vue'
import {
  HARNESS_STATUS_CHIPS,
  HARNESS_STATUS_LABELS,
  harnessDetails,
  harnessUpdatable,
} from '@/lib/labels'
import { THEME_LABELS } from '@/lib/theme'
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
  // Connexion de chaque harnais installé (gardée une heure par le serveur).
  for (const id of harnesses.ready) void harnesses.check(id).catch(() => undefined)
})

watch(
  () => store.settings,
  (settings) => {
    if (!settings) return
    form.value = structuredClone(toRaw(settings))
    original.value = JSON.stringify(form.value)
  },
  { immediate: true },
)

// The theme and the harness actions apply at once: they stay out of `form`.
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

// Installé ou mis à jour : de nouveaux modèles peuvent être proposés.
watch(
  () => harnesses.ready.join(),
  () => void store.loadModels(true),
)

function connection(id: HarnessId): string | undefined {
  const check = harnesses.checks[id]
  if (!check) return undefined
  return check.authenticated ? 'connecté' : (check.error ?? 'non connecté').toLowerCase()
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

const SOURCE_LABELS = {
  settings: 'ce réglage',
  env: 'variable d’environnement',
  cli: 'gh ou glab',
} as const

function tokenLine(status: ForgeTokenStatus | undefined): string | undefined {
  if (!status) return undefined
  if (!status.ok) return status.error
  const source = status.source ? ` (${SOURCE_LABELS[status.source]})` : ''
  return `Valide · ${status.login}${source} · lecture des PR, de la CI et des artefacts`
}

const NOTIFY_LABELS = {
  question: 'Un agent pose une question',
  apk: 'Un APK est prêt',
  pr: 'Une PR est créée ou fusionnée',
  ciFailed: 'La CI échoue',
  review: 'Une review est terminée',
  ticketMoved: 'Un ticket change de colonne',
} as const
</script>

<template>
  <div>
    <header class="page-header">
      <nav aria-label="Fil d’Ariane" class="breadcrumb">
        <span class="scope">Application</span>
      </nav>
      <div class="row">
        <h1>Réglages</h1>
        <span class="spacer"></span>
        <template v-if="dirty">
          <span class="chip chip-warn" role="status">
            <span class="dot" aria-hidden="true"></span>Modifications non enregistrées
          </span>
          <button type="button" class="btn" :disabled="saving" @click="discard">Annuler</button>
        </template>
        <span v-else-if="saved" class="ok-text" role="status">Réglages enregistrés</span>
        <button
          type="submit"
          form="settings"
          class="btn btn-primary"
          :disabled="saving || !dirty"
          :aria-busy="saving"
        >
          Enregistrer
        </button>
      </div>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    </header>

    <form v-if="form" id="settings" class="page-body" @submit.prevent="save">
      <nav aria-label="Sections des réglages" class="sections">
        <a href="#appearance">Apparence</a>
        <a href="#harnesses">Harnais</a>
        <a href="#agents">Agents</a>
        <a href="#forges">Forges et CI</a>
        <a href="#git">Commits et PR</a>
        <a href="#tools">Outils de développement</a>
        <a href="#mobile">Appareils mobiles</a>
        <a href="#notif">Notifications</a>
        <a href="#access">Accès</a>
      </nav>

      <div class="panels">
        <section id="appearance" class="card panel">
          <h2>Apparence</h2>
          <div role="group" aria-label="Thème" class="segmented">
            <button
              v-for="(label, value) in THEME_LABELS"
              :key="value"
              type="button"
              :aria-pressed="theme.preference.value === value"
              @click="theme.preference.value = value"
            >
              {{ label }}
            </button>
          </div>
          <p class="hint">
            Ce choix ne s’applique qu’à ce navigateur. « Système » suit le thème de l’appareil.
          </p>
        </section>

        <section id="harnesses" class="card panel">
          <h2>Harnais</h2>
          <p class="hint">
            Les outils qui font tourner les agents. Ils s’installent à la demande dans le volume de
            données, et leurs identifiants restent dans le dossier personnel du serveur.
          </p>
          <div v-for="h in harnesses.list" :key="h.id" class="agent">
            <span class="avatar" aria-hidden="true">{{ HARNESSES[h.id].avatar }}</span>
            <div class="agent-text">
              <span class="agent-name">{{ HARNESSES[h.id].name }}</span>
              <span class="hint">
                {{ harnessDetails(h) }}
                <template v-if="connection(h.id)"> · {{ connection(h.id) }}</template>
                <template v-if="harnessUpdatable(h)"> · v{{ h.targetVersion }} disponible</template>
              </span>
              <span v-if="h.status === 'error'" class="status bad">{{ h.error }}</span>
              <span v-if="harnessErrors[h.id]" class="status bad" role="alert">{{
                harnessErrors[h.id]
              }}</span>
            </div>
            <span class="chip" :class="HARNESS_STATUS_CHIPS[h.status]">
              {{ HARNESS_STATUS_LABELS[h.status] }}
            </span>
            <div class="agent-actions">
              <button
                v-if="h.status === 'absent' || h.status === 'error'"
                type="button"
                class="btn btn-sm btn-primary"
                @click="harnessAction(h.id, () => harnesses.install(h.id))"
              >
                Installer
              </button>
              <template v-else-if="h.status === 'ready'">
                <button
                  v-if="harnessUpdatable(h)"
                  type="button"
                  class="btn btn-sm"
                  @click="harnessAction(h.id, () => harnesses.install(h.id))"
                >
                  Mettre à jour
                </button>
                <button type="button" class="btn btn-sm" @click="login?.open(harnessLogin(h.id))">
                  Se connecter
                </button>
                <button
                  type="button"
                  class="btn btn-sm btn-ghost"
                  @click="((toUninstall = h.id), confirmUninstall?.open())"
                >
                  Désinstaller
                </button>
              </template>
            </div>
          </div>
          <div class="grid">
            <div class="field">
              <label for="par">Agents en parallèle</label>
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
              <label for="iso">Isolation</label>
              <select id="iso" class="input">
                <option>Un git worktree par ticket</option>
                <option disabled>Un conteneur par exécution (bientôt)</option>
              </select>
            </div>
            <div v-for="id in harnesses.ready" :key="id" class="field">
              <label :for="`${id}-model`">Modèle {{ HARNESSES[id].label }}</label>
              <!-- Saisie libre si le harnais n'a pas pu fournir sa liste. -->
              <input
                v-if="store.models && !store.hasModels(id)"
                :id="`${id}-model`"
                :value="form.harnessModels[id] ?? ''"
                class="input mono"
                placeholder="par défaut"
                @change="setModel(id, ($event.target as HTMLInputElement).value.trim())"
              />
              <select
                v-else
                :id="`${id}-model`"
                :value="form.harnessModels[id] ?? ''"
                class="input"
                @change="setModel(id, ($event.target as HTMLSelectElement).value)"
              >
                <option value="">Par défaut</option>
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
            Lancer l’agent review quand un ticket entre en Review
          </label>
          <p class="hint">
            Pour les projets en lancement automatique ; chaque projet peut changer ce réglage.
          </p>
        </section>

        <section id="agents" class="card panel">
          <h2>Agents</h2>
          <p class="hint">
            Consignes propres à chaque agent : son rôle et ses étapes. Vide : le prompt par défaut,
            affiché en grisé. Kanbrigade ajoute toujours les outils du ticket, la manière de poser
            les questions, la langue et, pour l’agent dev, les conventions de commit. Chaque projet
            peut les changer.
          </p>
          <AgentPromptsFields
            v-model="form.agentPrompts"
            id-prefix="settings"
            :placeholders="DEFAULT_ROLE_PROMPTS"
          />
        </section>

        <section id="forges" class="card panel">
          <h2>Forges et CI</h2>
          <ToolInstallList v-bind="forgeCliInstalls" manage />
          <div class="grid">
            <div class="field">
              <label for="gh">Jeton GitHub</label>
              <input
                id="gh"
                v-model="form.githubToken"
                class="input"
                type="password"
                autocomplete="off"
                placeholder="gh auth token si vide"
              />
              <span
                v-if="tokenLine(tokens.github)"
                class="status"
                :class="{ bad: !tokens.github?.ok }"
                >{{ tokenLine(tokens.github) }}</span
              >
            </div>
            <div class="field">
              <label for="gl">Instance GitLab</label>
              <input
                id="gl"
                v-model="form.gitlabUrl"
                class="input"
                type="text"
                placeholder="https://gitlab.exemple.fr"
              />
            </div>
            <div class="field">
              <label for="glt">Jeton GitLab</label>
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
              <label for="poll">Vérifier l’état de la CI</label>
              <select id="poll" v-model.number="form.ciPollMinutes" class="input">
                <option :value="2">Toutes les 2 minutes</option>
                <option :value="5">Toutes les 5 minutes</option>
                <option :value="15">Toutes les 15 minutes</option>
              </select>
            </div>
          </div>
          <p class="hint">
            Par interrogation régulière : le serveur n’a pas besoin d’être joignable par des
            webhooks. Kanbrigade suit la PR de chaque ticket en Dev et en Review (retrouvée par sa
            branche si l’agent ne l’a pas transmise), récupère l’APK des artefacts de CI et passe le
            ticket en Fait quand la PR est fusionnée. Les agents ouvrent les PR avec
            <code>gh</code> ou <code>glab</code>.
          </p>
        </section>

        <section id="git" class="card panel">
          <h2>Commits et PR</h2>
          <div class="grid">
            <div class="field">
              <label for="git-name">Nom de l’auteur</label>
              <input
                id="git-name"
                v-model.trim="form.git.userName"
                class="input"
                type="text"
                autocomplete="off"
                placeholder="configuration git du serveur"
              />
            </div>
            <div class="field">
              <label for="git-email">E-mail de l’auteur</label>
              <input
                id="git-email"
                v-model.trim="form.git.userEmail"
                class="input"
                type="email"
                autocomplete="off"
                placeholder="configuration git du serveur"
              />
            </div>
            <div class="field">
              <label for="git-format">Format des commits</label>
              <select id="git-format" v-model="form.git.commitFormat" class="input">
                <option v-for="(label, value) in COMMIT_FORMAT_LABELS" :key="value" :value="value">
                  {{ label }}
                </option>
              </select>
            </div>
            <div class="field">
              <label for="git-language">Langue des commits et des PR</label>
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
                  v-for="language in GIT_LANGUAGE_SUGGESTIONS"
                  :key="language"
                  :value="language"
                />
              </datalist>
            </div>
          </div>
          <p class="hint">
            Auteur des commits des agents (vide : <code>user.name</code> et
            <code>user.email</code> de la configuration git du serveur), format de leurs messages et
            langue des messages, du titre et de la description des pull requests (à choisir dans la
            liste ou à écrire ; vide : l’anglais). Chaque projet peut les changer.
          </p>
        </section>

        <section id="tools" class="card panel">
          <h2>Outils de développement</h2>
          <p class="hint">
            Pour que les agents installent, testent et lancent les projets. mise installe dans le
            volume de données les versions de Node, Python, Java… que demande chaque dépôt
            (<code>.nvmrc</code>, <code>.python-version</code>, <code>.tool-versions</code>,
            <code>mise.toml</code>), sans droits administrateur. Le SDK Android (command-line tools,
            JDK 17) sert à construire les applications Android avec Gradle. Chacun s’active dans les
            projets qui en ont besoin, et s’installe tout seul au premier qui l’active. Installer le
            SDK Android, ici ou depuis un projet, vaut acceptation de ses
            <a :href="ANDROID_SDK_LICENSE_URL" target="_blank" rel="noopener">licences</a>.
          </p>
          <ToolInstallList v-bind="devToolInstalls" manage />
        </section>

        <section id="mobile" class="card panel">
          <h2>Appareils mobiles</h2>
          <div class="field">
            <label for="public-url">Adresse du serveur depuis le téléphone</label>
            <input
              id="public-url"
              v-model="form.publicUrl"
              class="input mono"
              type="url"
              placeholder="http://192.168.1.20:3000"
            />
            <span class="status neutral"
              >Lien du QR code de l’APK et des notifications : réseau local, Tailscale ou reverse
              proxy. Vide : l’adresse de ce navigateur.</span
            >
          </div>
          <p class="hint">
            L’interface est une PWA : ouvrez-la sur le téléphone puis « Ajouter à l’écran d’accueil
            ». L’appairage par QR code et les jetons révocables arrivent avec l’authentification.
          </p>
        </section>

        <section id="notif" class="card panel">
          <h2>Notifications</h2>
          <div class="grid">
            <div class="field">
              <label for="apprise">Serveur Apprise API</label>
              <input
                id="apprise"
                v-model="form.appriseUrl"
                class="input"
                type="url"
                placeholder="http://apprise:8000"
              />
            </div>
            <div class="field">
              <label for="apprise-urls">URLs Apprise</label>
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
              <label for="apprise-key">Clé de configuration</label>
              <input id="apprise-key" v-model="form.appriseKey" class="input mono" type="text" />
            </div>
          </div>
          <p class="hint">
            Renseignez les URLs Apprise (séparées par des espaces) pour un envoi sans état, ou
            laissez-les vides pour utiliser la configuration enregistrée sous cette clé sur le
            serveur Apprise.
          </p>
          <fieldset>
            <legend>Me prévenir quand</legend>
            <label v-for="(label, key) in NOTIFY_LABELS" :key="key" class="check">
              <input v-model="form.notifyOn[key]" type="checkbox" />
              {{ label }}
            </label>
          </fieldset>
        </section>

        <section id="access" class="card panel">
          <h2>Accès</h2>
          <fieldset>
            <legend>Authentification</legend>
            <label class="check">
              <input v-model="form.authMode" type="radio" value="password" />
              Mot de passe Kanbrigade
            </label>
            <label class="check">
              <input v-model="form.authMode" type="radio" value="proxy" />
              Déléguée au reverse proxy (Authelia, Authentik…)
            </label>
          </fieldset>
          <p class="hint">
            Pas encore appliquée : en attendant, n’exposez Kanbrigade que derrière votre reverse
            proxy authentifié ou sur le réseau local.
          </p>
        </section>
      </div>
    </form>
    <p v-else class="empty">Chargement…</p>

    <TerminalLoginDialog ref="login" @connected="store.loadModels(true)" />
    <ConfirmDialog
      ref="confirmUninstall"
      :title="`Désinstaller ${toUninstall ? HARNESSES[toUninstall].name : ''} ?`"
      confirm-label="Désinstaller"
      :action="uninstall"
    >
      <p>
        Ses paquets sont supprimés du volume de données ; ses identifiants restent dans le dossier
        personnel du serveur. Vous pourrez le réinstaller à tout moment.
      </p>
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
