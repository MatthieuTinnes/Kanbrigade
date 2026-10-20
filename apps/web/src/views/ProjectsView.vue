<script setup lang="ts">
import { AGENT_LABELS, ROLE_LABELS, type AgentKind, type TicketStoreKind } from '@kanbrigade/shared'
import { onMounted, reactive, ref } from 'vue'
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
const error = ref<string>()
const saving = ref(false)

onMounted(() => void projects.fetchAll())

async function submit() {
  saving.value = true
  error.value = undefined
  try {
    const project = await projects.create({ ...form, repoUrl: form.repoUrl.trim() })
    form.repoUrl = ''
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
        <h2 id="add-title">Ajouter un projet</h2>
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
          :disabled="saving || !form.repoUrl.trim()"
        >
          Cloner et créer le tableau
        </button>
      </form>
    </div>
  </div>
</template>

<style scoped>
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
.add h2 {
  margin: 0;
  font-size: 17px;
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
