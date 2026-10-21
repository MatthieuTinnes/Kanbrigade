<script setup lang="ts">
import {
  AGENT_LABELS,
  ROLE_LABELS,
  type AgentKind,
  type RepoVisibility,
  type TicketStoreKind,
} from '@kanbrigade/shared'
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { plural } from '@/lib/format'
import { useProjectsStore } from '@/stores/projects'

const router = useRouter()
const projects = useProjectsStore()

const form = reactive({
  repoUrl: '',
  defaultBranch: 'main',
  ticketStore: 'kanbrigade' as TicketStoreKind,
  defaultAgents: { spec: 'claude', dev: 'claude', review: 'codex' } as Record<
    'spec' | 'dev' | 'review',
    AgentKind
  >,
  autoRun: false,
})
/** Dépôt existant à cloner, ou nouveau dépôt créé sur la forge. */
const mode = ref<'existing' | 'new'>('existing')
const repo = reactive({
  forge: 'github' as 'github' | 'gitlab',
  namespace: '',
  name: '',
  description: '',
  visibility: 'private' as RepoVisibility,
})
const error = ref<string>()
const saving = ref(false)

const canSubmit = computed(() =>
  mode.value === 'existing' ? Boolean(form.repoUrl.trim()) : Boolean(repo.name.trim()),
)

const VISIBILITIES: { value: RepoVisibility; title: string; desc: string }[] = [
  { value: 'private', title: 'Privé', desc: 'Visible par vous et les membres invités.' },
  {
    value: 'internal',
    title: 'Interne',
    desc: 'Tous les membres de l’instance GitLab ou de l’entreprise GitHub.',
  },
  { value: 'public', title: 'Public', desc: 'Visible par tout le monde.' },
]

onMounted(() => void projects.fetchAll())

async function submit() {
  saving.value = true
  error.value = undefined
  try {
    const { ticketStore, defaultAgents, autoRun } = form
    const project =
      mode.value === 'existing'
        ? await projects.create({ ...form, repoUrl: form.repoUrl.trim() })
        : await projects.createRepository({
            ...repo,
            name: repo.name.trim(),
            namespace: repo.namespace.trim() || undefined,
            description: repo.description.trim() || undefined,
            ticketStore,
            defaultAgents,
            autoRun,
          })
    form.repoUrl = ''
    Object.assign(repo, { name: '', description: '' })
    await router.push({ name: 'board', params: { projectId: project.id } })
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    saving.value = false
  }
}

async function toggleAutoRun(id: string, autoRun: boolean) {
  await projects.update(id, { autoRun })
}

const FORGE_LABELS = { github: 'GitHub', gitlab: 'GitLab', other: 'Git' }
</script>

<template>
  <div>
    <header class="page-header">
      <div class="row">
        <h1>Projets</h1>
        <span class="subtitle">Un tableau par dépôt git</span>
      </div>
    </header>

    <div class="body">
      <section aria-label="Vos projets" class="list">
        <p v-if="projects.loaded && !projects.projects.length" class="card empty">
          Aucun projet. Ajoutez un dépôt pour créer son tableau.
        </p>
        <article v-for="p in projects.projects" :key="p.id" class="card project">
          <RouterLink :to="{ name: 'board', params: { projectId: p.id } }" class="project-link">
            <span class="name">{{ p.name }}</span>
            <span class="mono meta">{{ FORGE_LABELS[p.forge] }} · {{ p.defaultBranch }}</span>
          </RouterLink>
          <div class="chips">
            <span class="chip">{{ plural(p.ticketCount, 'ticket') }}</span>
            <span v-if="p.status === 'cloning'" class="chip chip-info">Clonage…</span>
            <span v-if="p.status === 'error'" class="chip chip-danger" :title="p.error"
              >Clone échoué</span
            >
            <span v-if="p.runningCount" class="chip chip-ok">
              <span class="dot" aria-hidden="true"></span
              >{{ plural(p.runningCount, 'agent en cours', 'agents en cours') }}
            </span>
            <span v-if="p.questionCount" class="chip chip-info">{{
              plural(p.questionCount, 'question')
            }}</span>
          </div>
          <div class="store">
            {{
              p.ticketStore === 'repo'
                ? 'Tickets dans le dépôt (.kanban/)'
                : 'Tickets dans Kanbrigade'
            }}
            · Spec {{ AGENT_LABELS[p.defaultAgents.spec] }}, Dev
            {{ AGENT_LABELS[p.defaultAgents.dev] }}, Review
            {{ AGENT_LABELS[p.defaultAgents.review] }}
          </div>
          <label class="auto">
            <input
              type="checkbox"
              :checked="p.autoRun"
              @change="toggleAutoRun(p.id, ($event.target as HTMLInputElement).checked)"
            />
            Lancer l’agent de la colonne quand un ticket y entre
          </label>
          <p v-if="p.status === 'error'" class="error-text small">{{ p.error }}</p>
        </article>
      </section>

      <form aria-labelledby="add-title" class="card add" @submit.prevent="submit">
        <div class="add-head">
          <h2 id="add-title">Ajouter un projet</h2>
          <div role="group" aria-label="Dépôt" class="segmented">
            <button type="button" :aria-pressed="mode === 'existing'" @click="mode = 'existing'">
              Dépôt existant
            </button>
            <button type="button" :aria-pressed="mode === 'new'" @click="mode = 'new'">
              Nouveau dépôt
            </button>
          </div>
        </div>
        <template v-if="mode === 'new'">
          <div class="field">
            <label for="forge">Forge</label>
            <select id="forge" v-model="repo.forge" class="input">
              <option value="github">GitHub</option>
              <option value="gitlab">GitLab</option>
            </select>
            <span class="hint">
              Créé avec le jeton de Réglages › Forges et CI, puis cloné par SSH.
            </span>
          </div>
          <div class="field">
            <label for="namespace">{{ repo.forge === 'github' ? 'Organisation' : 'Groupe' }}</label>
            <input
              id="namespace"
              v-model="repo.namespace"
              class="input mono"
              type="text"
              :placeholder="repo.forge === 'github' ? 'mon-organisation' : 'groupe/sous-groupe'"
            />
            <span class="hint">Vide : votre compte personnel.</span>
          </div>
          <div class="field">
            <label for="repo-name">Nom du dépôt</label>
            <input
              id="repo-name"
              v-model="repo.name"
              class="input mono"
              type="text"
              placeholder="carnet"
              pattern="[\w.\-]+"
              required
            />
          </div>
          <div class="field">
            <label for="repo-desc">Description</label>
            <input id="repo-desc" v-model="repo.description" class="input" type="text" />
          </div>
          <fieldset>
            <legend>Visibilité du dépôt</legend>
            <label v-for="v in VISIBILITIES" :key="v.value" class="choice">
              <input v-model="repo.visibility" type="radio" name="visibility" :value="v.value" />
              <span class="choice-text">
                <span class="choice-title">{{ v.title }}</span>
                <span class="choice-desc">{{ v.desc }}</span>
              </span>
            </label>
          </fieldset>
        </template>
        <template v-else>
          <div class="field">
            <label for="repo">URL du dépôt</label>
            <input
              id="repo"
              v-model="form.repoUrl"
              class="input mono"
              type="text"
              placeholder="git@github.com:vous/projet.git"
              required
            />
            <span class="hint">
              GitHub ou GitLab, détecté depuis l’URL. Le clone utilise les clés SSH du serveur.
            </span>
          </div>
          <div class="field">
            <label for="branch">Branche principale</label>
            <input id="branch" v-model="form.defaultBranch" class="input" type="text" required />
          </div>
        </template>
        <fieldset>
          <legend>Où ranger les tickets</legend>
          <label class="choice">
            <input v-model="form.ticketStore" type="radio" name="store" value="kanbrigade" />
            <span class="choice-text">
              <span class="choice-title">Dans Kanbrigade</span>
              <span class="choice-desc">Fichiers markdown dans le volume de données.</span>
            </span>
          </label>
          <label class="choice">
            <input v-model="form.ticketStore" type="radio" name="store" value="repo" />
            <span class="choice-text">
              <span class="choice-title">Dans le dépôt</span>
              <span class="choice-desc">
                Dossier <code>.kanban/</code> du clone ; à commiter vous-même pour l’instant.
              </span>
            </span>
          </label>
        </fieldset>
        <fieldset>
          <legend>Agent par défaut pour chaque étape</legend>
          <div class="agents">
            <div v-for="(label, role) in ROLE_LABELS" :key="role" class="field">
              <label :for="`a-${role}`">{{ label }}</label>
              <select :id="`a-${role}`" v-model="form.defaultAgents[role]" class="input">
                <option v-for="(name, kind) in AGENT_LABELS" :key="kind" :value="kind">
                  {{ name }}
                </option>
              </select>
            </div>
          </div>
        </fieldset>
        <label class="auto">
          <input v-model="form.autoRun" type="checkbox" />
          Lancer l’agent de la colonne quand un ticket y entre
        </label>
        <p v-if="error" class="error-text">{{ error }}</p>
        <button
          type="submit"
          class="btn btn-primary btn-lg"
          :disabled="saving || !canSubmit"
          :aria-busy="saving"
        >
          <span v-if="saving" class="spinner" aria-hidden="true"></span>
          <template v-if="saving">
            {{ mode === 'new' ? 'Création du dépôt…' : 'Ajout du projet…' }}
          </template>
          <template v-else>
            {{ mode === 'new' ? 'Créer le dépôt et le tableau' : 'Cloner et créer le tableau' }}
          </template>
        </button>
      </form>
    </div>
  </div>
</template>

<style scoped>
.spinner {
  width: 16px;
  height: 16px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spinner {
    animation-duration: 2.4s;
  }
}
.subtitle {
  font-size: 14px;
  color: var(--subtle);
}
.body {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 24px;
  padding: 24px 32px 40px;
}
.list {
  flex: 999 1 480px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.project {
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.project-link {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px 12px;
  color: var(--text);
  text-decoration: none;
}
.name {
  font-size: 17px;
  font-weight: 600;
}
.meta,
.store,
.small {
  font-size: 12px;
  color: var(--subtle);
}
.store {
  font-size: 13px;
  color: var(--muted);
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.auto {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--muted);
}
.auto input {
  width: 16px;
  height: 16px;
  accent-color: var(--accent);
}
.add {
  flex: 1 1 380px;
  min-width: 0;
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.add-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.add h2 {
  margin: 0;
  font-size: 17px;
}
.segmented {
  display: flex;
  gap: 2px;
  padding: 3px;
  background: var(--segmented);
  border-radius: 8px;
}
.segmented button {
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 13px;
  font-weight: 500;
}
.segmented button[aria-pressed='true'] {
  background: var(--surface);
  color: var(--text);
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
  margin-bottom: 8px;
  font-size: 14px;
  font-weight: 500;
}
.agents {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.agents label {
  font-size: 13px;
}
@media (max-width: 720px) {
  .body {
    padding: 16px;
  }
}
</style>
