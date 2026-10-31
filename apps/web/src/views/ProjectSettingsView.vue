<script setup lang="ts">
import {
  AgentRole,
  DEFAULT_AGENT_PROMPTS,
  DEFAULT_PROJECT_GIT,
  DEFAULT_PROJECT_PREVIEW,
  DEFAULT_ROLE_MODELS,
  DEFAULT_ROLE_PROMPTS,
  type AgentPrompts,
  type AutoReview,
  type DefaultAgents,
  type ProjectSummary,
} from '@kanbrigade/shared'
import { computed, onMounted, reactive, ref, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import AgentPromptsFields from '@/components/AgentPromptsFields.vue'
import AppIcon from '@/components/AppIcon.vue'
import AutoReviewField from '@/components/AutoReviewField.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import ProjectGitFields from '@/components/ProjectGitFields.vue'
import ProjectPreviewFields from '@/components/ProjectPreviewFields.vue'
import ProjectToolsFields from '@/components/ProjectToolsFields.vue'
import StepAgentsFields from '@/components/StepAgentsFields.vue'
import { TICKET_STORE_LABELS } from '@/lib/labels'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'

const props = defineProps<{ projectId: string }>()

const router = useRouter()
const projects = useProjectsStore()
const confirmDelete = useTemplateRef<InstanceType<typeof ConfirmDialog>>('confirmDelete')

const settings = useSettingsStore()

onMounted(() => void settings.ensure())

const project = computed(() => projects.byId(props.projectId))

/** Shown in the empty prompt fields: the application's prompt, else the default one. */
const promptPlaceholders = computed(
  () =>
    Object.fromEntries(
      AgentRole.options.map((role) => [
        role,
        settings.settings?.agentPrompts[role].trim() || DEFAULT_ROLE_PROMPTS[role],
      ]),
    ) as AgentPrompts,
)

// Projet supprimé (ici ou ailleurs) : retour à la liste.
watch(
  () => projects.loaded && !project.value,
  (missing) => {
    if (missing) void router.replace({ name: 'projects' })
  },
  { immediate: true },
)

// ── Formulaire ──

const edit = reactive({
  name: '',
  defaultBranch: '',
  defaultAgents: { spec: 'claude', dev: 'claude', review: 'claude' } as DefaultAgents,
  models: { ...DEFAULT_ROLE_MODELS },
  mise: false,
  git: { ...DEFAULT_PROJECT_GIT },
  agentPrompts: { ...DEFAULT_AGENT_PROMPTS },
  android: false,
  preview: { ...DEFAULT_PROJECT_PREVIEW },
  autoRun: false,
  autoReview: '' as AutoReview,
})
/** Valeurs enregistrées, pour savoir si le formulaire a changé. */
const original = ref<string>()
const error = ref<string>()
const saving = ref(false)
const saved = ref(false)

function reset(p: ProjectSummary) {
  Object.assign(edit, {
    name: p.name,
    defaultBranch: p.defaultBranch,
    defaultAgents: { ...p.defaultAgents },
    models: { ...p.models },
    mise: p.mise,
    git: { ...p.git },
    agentPrompts: { ...p.agentPrompts },
    android: p.android,
    preview: { ...p.preview },
    autoRun: p.autoRun,
    autoReview: p.autoReview,
  })
  original.value = JSON.stringify(edit)
}

// Repart du projet quand on en ouvre un autre, pas à chaque mise à jour reçue du serveur.
watch(
  () => project.value?.id,
  (id) => {
    error.value = undefined
    saved.value = false
    if (!id || !project.value) return
    projects.lastProjectId = id
    reset(project.value)
  },
  { immediate: true },
)

const dirty = computed(
  () => original.value !== undefined && JSON.stringify(edit) !== original.value,
)

watch(dirty, (value) => {
  if (value) saved.value = false
})

function discard() {
  if (project.value) reset(project.value)
  error.value = undefined
}

async function save() {
  const p = project.value
  if (!p) return
  saving.value = true
  error.value = undefined
  try {
    await projects.update(p.id, {
      ...edit,
      name: edit.name.trim(),
      defaultBranch: edit.defaultBranch.trim(),
    })
    original.value = JSON.stringify(edit)
    saved.value = true
    setTimeout(() => (saved.value = false), 2500)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    saving.value = false
  }
}

/** Projet en cours de suppression : reste affiché dans la modale jusqu'à sa fermeture. */
const toDelete = ref<ProjectSummary>()

function askDelete() {
  toDelete.value = project.value
  confirmDelete.value?.open()
}

async function remove() {
  if (!toDelete.value) return
  await projects.deleteProject(toDelete.value.id)
  await router.push({ name: 'projects' })
}

const SECTIONS = [
  { id: 'general', label: 'Général' },
  { id: 'agents', label: 'Agents' },
  { id: 'tools', label: 'Outils' },
  { id: 'preview', label: 'Prévisualisation' },
  { id: 'git', label: 'Commits et PR' },
  { id: 'danger', label: 'Zone sensible' },
]
</script>

<template>
  <div v-if="project">
    <header class="page-header">
      <nav aria-label="Fil d’Ariane" class="breadcrumb">
        <span class="scope scope-project">Projet</span>
        <RouterLink :to="{ name: 'board', params: { projectId } }">{{ project.name }}</RouterLink>
        <span aria-hidden="true">/</span>
        <span>Paramètres</span>
      </nav>
      <div class="row">
        <h1>Paramètres du projet</h1>
        <span class="spacer"></span>
        <template v-if="dirty">
          <span class="chip chip-warn" role="status">
            <span class="dot" aria-hidden="true"></span>Modifications non enregistrées
          </span>
          <button type="button" class="btn" :disabled="saving" @click="discard">Annuler</button>
        </template>
        <span v-else-if="saved" class="ok-text" role="status">Projet enregistré</span>
        <button
          type="submit"
          form="project-settings"
          class="btn btn-primary"
          :disabled="saving || !dirty"
          :aria-busy="saving"
        >
          Enregistrer
        </button>
      </div>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    </header>

    <form id="project-settings" class="page-body" @submit.prevent="save">
      <nav aria-label="Sections des paramètres" class="sections">
        <a
          v-for="section in SECTIONS"
          :key="section.id"
          :href="`#${section.id}`"
          :class="{ danger: section.id === 'danger' }"
          >{{ section.label }}</a
        >
      </nav>

      <div class="panels">
        <section id="general" class="card panel" aria-labelledby="general-title">
          <div class="panel-head">
            <h2 id="general-title">Général</h2>
            <p class="hint">Le nom affiché partout et la branche d’où partent les worktrees.</p>
          </div>
          <div class="grid">
            <div class="field">
              <label for="edit-name">Nom du projet</label>
              <input id="edit-name" v-model="edit.name" class="input" type="text" required />
            </div>
            <div class="field">
              <label for="edit-branch">Branche principale</label>
              <input
                id="edit-branch"
                v-model="edit.defaultBranch"
                class="input mono"
                type="text"
                required
              />
            </div>
          </div>
          <dl class="facts fixed">
            <dt>Dépôt</dt>
            <dd class="mono small">{{ project.repoUrl }}</dd>
            <dt>Tickets</dt>
            <dd class="fixed-value">
              {{ TICKET_STORE_LABELS[project.ticketStore] }}
              <span class="chip chip-outline">
                <AppIcon name="lock" :size="12" :stroke-width="2.25" />
                Choisi à la création
              </span>
            </dd>
          </dl>
        </section>

        <section id="agents" class="card panel" aria-labelledby="agents-title">
          <div class="panel-head">
            <h2 id="agents-title">Agents</h2>
            <p class="hint">L’agent et le modèle de chaque étape, et ce qui se lance tout seul.</p>
          </div>
          <StepAgentsFields
            v-model:agents="edit.defaultAgents"
            v-model:models="edit.models"
            id-prefix="edit"
          />
          <label class="check">
            <input v-model="edit.autoRun" type="checkbox" />
            Lancer l’agent de la colonne quand un ticket y entre
          </label>
          <AutoReviewField
            id="edit-auto-review"
            v-model="edit.autoReview"
            :disabled="!edit.autoRun"
          />
          <div class="panel-head">
            <h3>Prompts des agents</h3>
            <p class="hint">
              Consignes propres à chaque agent. Vide : le prompt de
              <RouterLink :to="{ name: 'settings', hash: '#agents' }">Réglages › Agents</RouterLink
              >, sinon le prompt par défaut, affiché en grisé. Les outils du ticket, la langue et
              les conventions de commit sont toujours ajoutés.
            </p>
          </div>
          <AgentPromptsFields
            v-model="edit.agentPrompts"
            id-prefix="edit"
            :placeholders="promptPlaceholders"
          />
        </section>

        <section id="tools" class="card panel" aria-labelledby="tools-title">
          <div class="panel-head">
            <h2 id="tools-title">Outils</h2>
            <p class="hint">Installés sur le serveur au premier projet qui les active.</p>
          </div>
          <ProjectToolsFields v-model:mise="edit.mise" v-model:android="edit.android" />
        </section>

        <section id="preview" class="card panel" aria-labelledby="preview-title">
          <div class="panel-head">
            <h2 id="preview-title">Prévisualisation</h2>
            <p class="hint">
              Comment lancer l’application d’un ticket sur le serveur, depuis son worktree, pour la
              tester dans le navigateur du serveur. Avec mise activé, les versions d’outils du dépôt
              sont installées avant. Vide : la valeur par défaut du type, affichée en grisé.
            </p>
          </div>
          <ProjectPreviewFields v-model="edit.preview" id-prefix="edit" />
        </section>

        <section id="git" class="card panel" aria-labelledby="git-title">
          <div class="panel-head">
            <h2 id="git-title">Commits et PR</h2>
            <p class="hint">
              Auteur, format et langue des commits et des pull requests des agents. Vide : le
              réglage de
              <RouterLink :to="{ name: 'settings', hash: '#git' }"
                >Réglages › Commits et PR</RouterLink
              >, affiché en grisé.
            </p>
          </div>
          <ProjectGitFields v-model="edit.git" id-prefix="edit" />
        </section>

        <section id="danger" class="card panel danger-zone" aria-labelledby="danger-title">
          <div class="danger-text">
            <h2 id="danger-title">Supprimer le projet</h2>
            <p class="hint">
              Efface le tableau et ses tickets, l’historique des agents, questions et reviews, le
              clone et les worktrees, et les APK récupérés. Le dépôt distant et ses PR ne sont pas
              touchés.
            </p>
          </div>
          <button type="button" class="btn btn-danger" @click="askDelete">
            Supprimer le projet…
          </button>
        </section>
      </div>
    </form>

    <ConfirmDialog
      ref="confirmDelete"
      title="Supprimer le projet ?"
      confirm-label="Supprimer le projet"
      :action="remove"
    >
      <p>
        <strong>{{ toDelete?.name }}</strong> et tout ce que Kanbrigade en garde seront effacés :
      </p>
      <ul>
        <li>le tableau et ses tickets ;</li>
        <li>l’historique des agents, questions et reviews ;</li>
        <li>le clone du dépôt et les worktrees ;</li>
        <li>les APK récupérés de la CI.</li>
      </ul>
      <p>Le dépôt distant et ses PR ne sont pas touchés.</p>
    </ConfirmDialog>
  </div>
</template>

<style scoped>
.page-header .error-text {
  margin: 0;
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--subtle);
}
.small {
  font-size: 12px;
}
.sections a.danger {
  color: var(--danger);
}
.panel-head {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 16px;
}
.fixed {
  padding: 14px 16px;
  border-radius: 10px;
  background: var(--surface-subtle);
  font-size: 13px;
}
.fixed-value {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.danger-zone {
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px 24px;
  border-color: var(--danger-soft);
}
.danger-text {
  flex: 1 1 360px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.danger-zone h2 {
  color: var(--danger);
}
</style>
