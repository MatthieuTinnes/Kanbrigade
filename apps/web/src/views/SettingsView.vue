<script setup lang="ts">
import {
  AGENT_LABELS,
  type AgentKind,
  type ForgeTokenStatus,
  type PublicSettings,
} from '@kanbrigade/shared'
import { onMounted, ref, toRaw, watch } from 'vue'
import { api } from '@/api/client'
import { useSettingsStore } from '@/stores/settings'

const store = useSettingsStore()
const form = ref<PublicSettings>()
const saved = ref(false)
const error = ref<string>()
const tokens = ref<Partial<Record<ForgeTokenStatus['forge'], ForgeTokenStatus>>>({})

async function loadTokens() {
  const list = await api.forgeTokens().catch(() => [])
  tokens.value = Object.fromEntries(list.map((t) => [t.forge, t]))
}

onMounted(() => {
  void store.load()
  void loadTokens()
  void store.loadModels()
})

const MODEL_KEYS = { claude: 'claudeModel', codex: 'codexModel' } as const satisfies Record<
  AgentKind,
  keyof PublicSettings
>
watch(
  () => store.settings,
  (settings) => {
    if (settings) form.value = structuredClone(toRaw(settings))
  },
  { immediate: true },
)

async function save() {
  if (!form.value) return
  error.value = undefined
  try {
    await store.save(form.value)
    void loadTokens()
    saved.value = true
    setTimeout(() => (saved.value = false), 2500)
  } catch (e) {
    error.value = (e as Error).message
  }
}

const SOURCE_LABELS = {
  settings: 'ce réglage',
  env: 'variable d’environnement',
  cli: 'CLI de l’agent',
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
      <h1>Réglages</h1>
    </header>

    <form v-if="form" class="layout" @submit.prevent="save">
      <nav aria-label="Sections des réglages" class="sections">
        <a href="#agents">Agents</a>
        <a href="#forges">Forges et CI</a>
        <a href="#mobile">Appareils mobiles</a>
        <a href="#notif">Notifications</a>
        <a href="#access">Accès</a>
      </nav>

      <div class="panels">
        <section id="agents" class="card panel">
          <h2>Agents</h2>
          <div v-for="agent in store.agents" :key="agent.agent" class="agent">
            <div class="agent-text">
              <span class="agent-name">{{
                agent.agent === 'claude' ? 'Claude Code' : 'Codex'
              }}</span>
              <span class="hint">
                {{ agent.agent === 'claude' ? 'Agent SDK et CLI' : 'SDK TypeScript et CLI' }} ·
                {{ agent.version ?? 'CLI introuvable' }}
              </span>
            </div>
            <span class="chip" :class="agent.available ? 'chip-ok' : 'chip-danger'">
              {{ agent.available ? 'Détecté' : 'Absent' }}
            </span>
          </div>
          <p class="hint">
            Les agents utilisent les identifiants de leur CLI sur le serveur (<code>claude</code>,
            <code>codex login</code>).
          </p>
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
            <div v-for="(key, agent) in MODEL_KEYS" :key="agent" class="field">
              <label :for="`${agent}-model`">Modèle {{ AGENT_LABELS[agent] }}</label>
              <!-- Saisie libre si le CLI n'a pas pu fournir sa liste. -->
              <input
                v-if="store.models && !store.models[agent].length"
                :id="`${agent}-model`"
                v-model="form[key]"
                class="input mono"
                placeholder="par défaut"
              />
              <select v-else :id="`${agent}-model`" v-model="form[key]" class="input">
                <option value="">Par défaut</option>
                <option
                  v-for="model in store.modelOptions(agent, form[key])"
                  :key="model.value"
                  :value="model.value"
                  :title="model.description"
                >
                  {{ model.label }}
                </option>
              </select>
            </div>
          </div>
        </section>

        <section id="forges" class="card panel">
          <h2>Forges et CI</h2>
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

        <div class="save">
          <button type="submit" class="btn btn-primary btn-lg">Enregistrer</button>
          <span v-if="saved" class="ok" role="status">Réglages enregistrés</span>
          <span v-if="error" class="error-text" role="alert">{{ error }}</span>
        </div>
      </div>
    </form>
    <p v-else class="empty">Chargement…</p>
  </div>
</template>

<style scoped>
.layout {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 24px;
  padding: 24px 32px 40px;
}
.sections {
  position: sticky;
  top: 24px;
  flex: 0 0 200px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sections a {
  display: flex;
  align-items: center;
  min-height: 40px;
  padding: 0 12px;
  border-radius: 8px;
  color: var(--muted);
  font-weight: 500;
  text-decoration: none;
}
.sections a:hover {
  background: var(--surface);
  color: var(--text);
}
.panels {
  flex: 1 1 560px;
  min-width: 0;
  max-width: 860px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.panel {
  padding: 20px 24px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  scroll-margin-top: 24px;
}
.panel h2 {
  margin: 0;
  font-size: 17px;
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
fieldset {
  margin: 0;
  padding: 0;
  border: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
legend {
  padding: 0;
  margin-bottom: 6px;
  font-size: 14px;
  font-weight: 500;
}
.check {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 32px;
}
.check input {
  width: 18px;
  height: 18px;
  accent-color: var(--accent);
}
.save {
  display: flex;
  align-items: center;
  gap: 16px;
}
.ok {
  color: var(--ok-text);
  font-weight: 500;
}
@media (max-width: 720px) {
  .layout {
    padding: 16px;
  }
  .sections {
    display: none;
  }
}
</style>
