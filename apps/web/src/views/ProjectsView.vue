<script setup lang="ts">
import {
  AGENT_LABELS,
  ANDROID_SDK_LICENSE_URL,
  DEFAULT_PROJECT_GIT,
  DEFAULT_ROLE_MODELS,
  DEV_TOOLS,
  ROLE_LABELS,
  type AgentRole,
  type AutoReview,
  type DefaultAgents,
  type DevToolId,
  type ProjectSummary,
  type RepoVisibility,
  type RoleModels,
  type TicketStoreKind,
} from '@kanbrigade/shared'
import { computed, nextTick, onMounted, reactive, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AutoReviewField from '@/components/AutoReviewField.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import ProjectGitFields from '@/components/ProjectGitFields.vue'
import RepoPicker from '@/components/RepoPicker.vue'
import StepAgentsFields from '@/components/StepAgentsFields.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import { plural } from '@/lib/format'
import { useDevToolsStore } from '@/stores/devTools'
import { useHarnessesStore } from '@/stores/harnesses'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'

const route = useRoute()
const router = useRouter()
const projects = useProjectsStore()
const settings = useSettingsStore()
const harnesses = useHarnessesStore()
const devTools = useDevToolsStore()
const isMobile = useIsMobile()
const panel = useTemplateRef<HTMLElement>('panel')
const confirmDelete = useTemplateRef<InstanceType<typeof ConfirmDialog>>('confirmDelete')

onMounted(async () => {
  void projects.fetchAll()
  void settings.ensure()
  void settings.loadModels()
  await harnesses.ensure()
  // Nouveau projet : le premier harnais installé pour chaque étape.
  const first = harnesses.ready[0]
  if (first) form.defaultAgents = { spec: first, dev: first, review: first }
})

// ── Sélection : le panneau de droite modifie le projet choisi, sinon en crée un ──

const selected = computed(() =>
  typeof route.query.project === 'string' ? projects.byId(route.query.project) : undefined,
)

async function select(id: string | undefined) {
  await router.replace({ query: id ? { project: id } : {} })
  // Sur mobile, le panneau est sous la liste.
  if (isMobile.value) {
    await nextTick()
    panel.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
}

// ── Création ──

const form = reactive({
  repoUrl: '',
  /** Vide : la branche par défaut du dépôt. */
  defaultBranch: '',
  ticketStore: 'kanbrigade' as TicketStoreKind,
  defaultAgents: { spec: 'claude', dev: 'claude', review: 'claude' } as DefaultAgents,
  models: { ...DEFAULT_ROLE_MODELS } as RoleModels,
  mise: false,
  git: { ...DEFAULT_PROJECT_GIT },
  android: false,
  autoRun: false,
  autoReview: '' as AutoReview,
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

const canCreate = computed(() =>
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

async function create() {
  saving.value = true
  error.value = undefined
  try {
    const { ticketStore, defaultAgents, models, mise, android, git, autoRun, autoReview } = form
    const project =
      mode.value === 'existing'
        ? await projects.create({
            ...form,
            repoUrl: form.repoUrl.trim(),
            defaultBranch: form.defaultBranch.trim() || undefined,
          })
        : await projects.createRepository({
            ...repo,
            name: repo.name.trim(),
            namespace: repo.namespace.trim() || undefined,
            description: repo.description.trim() || undefined,
            ticketStore,
            defaultAgents,
            models,
            mise,
            git,
            android,
            autoRun,
            autoReview,
          })
    form.repoUrl = ''
    form.defaultBranch = ''
    Object.assign(repo, { name: '', description: '' })
    await router.push({ name: 'board', params: { projectId: project.id } })
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    saving.value = false
  }
}

// ── Modification ──

const edit = reactive({
  name: '',
  defaultBranch: '',
  defaultAgents: { ...form.defaultAgents },
  models: { ...DEFAULT_ROLE_MODELS },
  mise: false,
  git: { ...DEFAULT_PROJECT_GIT },
  android: false,
  autoRun: false,
  autoReview: '' as AutoReview,
})
const saved = ref(false)

// Repart du projet quand on en choisit un autre, pas à chaque mise à jour reçue du serveur.
watch(
  () => selected.value?.id,
  () => {
    const p = selected.value
    error.value = undefined
    saved.value = false
    if (!p) return
    Object.assign(edit, {
      name: p.name,
      defaultBranch: p.defaultBranch,
      defaultAgents: { ...p.defaultAgents },
      models: { ...p.models },
      mise: p.mise,
      git: { ...p.git },
      android: p.android,
      autoRun: p.autoRun,
      autoReview: p.autoReview,
    })
  },
  { immediate: true },
)

async function update() {
  const p = selected.value
  if (!p) return
  saving.value = true
  error.value = undefined
  try {
    await projects.update(p.id, {
      ...edit,
      name: edit.name.trim(),
      defaultBranch: edit.defaultBranch.trim(),
    })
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
  toDelete.value = selected.value
  confirmDelete.value?.open()
}

async function remove() {
  if (!toDelete.value) return
  await projects.deleteProject(toDelete.value.id)
  await select(undefined)
}

// ── Affichage ──

const MISE_HINT =
  'Node, Python, Java… aux versions que demande le dépôt (.nvmrc, .python-version, ' +
  '.tool-versions, mise.toml), installées avant les agents dev et review. ' +
  'mise s’installe sur le serveur au premier projet qui l’active.'

const ANDROID_HINT =
  'Command-line tools et JDK 17, pour construire et tester l’application avec Gradle ' +
  '(serveur Linux x64) ; Gradle télécharge les plateformes et build-tools du projet. ' +
  'Pas d’émulateur : les tests instrumentés ne tournent pas.'

/** Installation en cours ou en échec d'un outil, pour un projet qui l'active. */
function toolState(id: DevToolId): string | undefined {
  const tool = devTools.tools[id]
  const { name } = DEV_TOOLS[id]
  if (tool?.status === 'installing') return `Installation de ${name} en cours…`
  if (tool?.status === 'error') return `Installation de ${name} impossible : ${tool.error}`
  return undefined
}

/** « Claude », ou « Claude · Opus 5.5 » si le projet fixe le modèle de l'étape. */
function stepLabel(p: ProjectSummary, role: AgentRole): string {
  const agent = p.defaultAgents[role]
  const model = p.models[role]
  return model
    ? `${AGENT_LABELS[agent]} · ${settings.modelLabel(agent, model)}`
    : AGENT_LABELS[agent]
}

const GIT_HINT =
  'Auteur, format et langue des commits et des pull requests des agents. ' +
  'Vide : le réglage de l’application (Réglages › Commits et PR).'

const FORGE_LABELS = { github: 'GitHub', gitlab: 'GitLab', other: 'Git' }
const STORE_LABELS: Record<TicketStoreKind, string> = {
  kanbrigade: 'Dans Kanbrigade',
  repo: 'Dans le dépôt (.kanban/)',
}
</script>

<template>
  <div>
    <header class="page-header">
      <div class="row">
        <h1>Projets</h1>
        <span class="subtitle">Un tableau par dépôt git</span>
        <span class="spacer"></span>
        <button
          v-if="selected"
          type="button"
          class="btn btn-primary btn-md"
          @click="select(undefined)"
        >
          Nouveau projet
        </button>
      </div>
    </header>

    <div class="page-body">
      <section aria-label="Vos projets" class="list">
        <p v-if="projects.loaded && !projects.projects.length" class="card empty">
          Aucun projet. Ajoutez un dépôt pour créer son tableau.
        </p>
        <article
          v-for="p in projects.projects"
          :key="p.id"
          class="card project"
          :class="{ selected: selected?.id === p.id }"
        >
          <div class="project-head">
            <button
              type="button"
              class="project-select"
              :aria-pressed="selected?.id === p.id"
              :aria-label="`Modifier ${p.name}`"
              @click="select(p.id)"
            ></button>
            <span class="project-title">
              <span class="name">{{ p.name }}</span>
              <span class="mono meta"
                >{{ FORGE_LABELS[p.forge]
                }}{{ p.defaultBranch ? ` · ${p.defaultBranch}` : '' }}</span
              >
            </span>
            <RouterLink
              :to="{ name: 'board', params: { projectId: p.id } }"
              class="btn btn-sm board-link"
            >
              Tableau
            </RouterLink>
          </div>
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
            <span v-if="p.autoRun" class="chip chip-outline">Lancement auto</span>
          </div>
          <dl class="steps">
            <div v-for="(label, role) in ROLE_LABELS" :key="role" class="step">
              <dt>{{ label }}</dt>
              <dd>{{ stepLabel(p, role) }}</dd>
            </div>
          </dl>
          <p v-if="p.status === 'error'" class="error-text small">{{ p.error }}</p>
        </article>
      </section>

      <aside ref="panel" class="card panel" aria-labelledby="panel-title">
        <!-- Modification du projet sélectionné -->
        <form v-if="selected" :key="selected.id" class="panel-form" @submit.prevent="update">
          <div class="panel-head">
            <div class="panel-title">
              <h2 id="panel-title">{{ selected.name }}</h2>
              <span class="mono meta">{{ selected.repoUrl }}</span>
            </div>
          </div>

          <section class="group">
            <h3 class="section-title">Dépôt</h3>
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
            <p class="hint">
              Tickets : {{ STORE_LABELS[selected.ticketStore] }}. Ne change pas après la création.
            </p>
          </section>

          <section class="group">
            <h3 class="section-title">Agents</h3>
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
          </section>

          <section class="group">
            <h3 class="section-title">Outils</h3>
            <label class="check">
              <input v-model="edit.mise" type="checkbox" />
              Installer les versions d’outils du projet avec mise
            </label>
            <p class="hint">{{ MISE_HINT }}</p>
            <p v-if="edit.mise && toolState('mise')" class="hint" role="status">
              {{ toolState('mise') }}
            </p>
            <label class="check">
              <input v-model="edit.android" type="checkbox" />
              Installer le SDK Android
            </label>
            <p class="hint">
              {{ ANDROID_HINT }} En l’activant, vous acceptez les
              <a :href="ANDROID_SDK_LICENSE_URL" target="_blank" rel="noopener"
                >licences du SDK Android</a
              >.
            </p>
            <p v-if="edit.android && toolState('android-sdk')" class="hint" role="status">
              {{ toolState('android-sdk') }}
            </p>
          </section>

          <section class="group">
            <h3 class="section-title">Commits et PR</h3>
            <ProjectGitFields v-model="edit.git" id-prefix="edit" />
            <p class="hint">{{ GIT_HINT }}</p>
          </section>

          <div class="actions">
            <button type="submit" class="btn btn-primary btn-lg" :disabled="saving">
              Enregistrer
            </button>
            <button type="button" class="btn btn-lg" @click="select(undefined)">Fermer</button>
            <span v-if="saved" class="ok-text" role="status">Projet enregistré</span>
            <span class="spacer"></span>
            <button type="button" class="btn btn-danger btn-lg" @click="askDelete">
              Supprimer
            </button>
          </div>
          <p v-if="error" class="error-text" role="alert">{{ error }}</p>
        </form>

        <!-- Création d'un projet -->
        <form v-else class="panel-form" @submit.prevent="create">
          <div class="panel-head">
            <div class="panel-title">
              <h2 id="panel-title">Nouveau projet</h2>
              <span class="meta">Choisissez un projet dans la liste pour le modifier.</span>
            </div>
          </div>

          <section class="group">
            <div class="group-head">
              <h3 class="section-title">Dépôt</h3>
              <div role="group" aria-label="Dépôt" class="segmented">
                <button
                  type="button"
                  :aria-pressed="mode === 'existing'"
                  @click="mode = 'existing'"
                >
                  Existant
                </button>
                <button type="button" :aria-pressed="mode === 'new'" @click="mode = 'new'">
                  Nouveau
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
                  Créé avec le jeton de Réglages › Forges et CI, puis cloné en HTTPS.
                </span>
              </div>
              <div class="field">
                <label for="namespace">{{
                  repo.forge === 'github' ? 'Organisation' : 'Groupe'
                }}</label>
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
                <legend>Visibilité</legend>
                <label v-for="v in VISIBILITIES" :key="v.value" class="choice">
                  <input
                    v-model="repo.visibility"
                    type="radio"
                    name="visibility"
                    :value="v.value"
                  />
                  <span class="choice-text">
                    <span class="choice-title">{{ v.title }}</span>
                    <span class="choice-desc">{{ v.desc }}</span>
                  </span>
                </label>
              </fieldset>
            </template>
            <template v-else>
              <RepoPicker @select="form.repoUrl = $event.repoUrl" />
              <div class="field">
                <label for="repo">URL du dépôt</label>
                <input
                  id="repo"
                  v-model="form.repoUrl"
                  class="input mono"
                  type="text"
                  placeholder="https://github.com/vous/projet.git"
                  required
                />
                <span class="hint">
                  Remplie par la liste ci-dessus, ou à coller. GitHub ou GitLab, détecté depuis
                  l’URL. Tout passe par HTTPS avec gh ou glab connecté : une URL SSH est convertie
                  en HTTPS.
                </span>
              </div>
              <div class="field">
                <label for="branch">Branche principale</label>
                <input
                  id="branch"
                  v-model="form.defaultBranch"
                  class="input mono"
                  type="text"
                  placeholder="Branche par défaut du dépôt"
                />
                <span class="hint">Vide : la branche par défaut du dépôt, lue au clone.</span>
              </div>
            </template>
          </section>

          <section class="group">
            <h3 class="section-title">Tickets</h3>
            <fieldset>
              <legend class="visually-hidden">Où ranger les tickets</legend>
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
          </section>

          <section class="group">
            <h3 class="section-title">Agents</h3>
            <StepAgentsFields
              v-model:agents="form.defaultAgents"
              v-model:models="form.models"
              id-prefix="new"
            />
            <label class="check">
              <input v-model="form.autoRun" type="checkbox" />
              Lancer l’agent de la colonne quand un ticket y entre
            </label>
            <AutoReviewField
              id="new-auto-review"
              v-model="form.autoReview"
              :disabled="!form.autoRun"
            />
          </section>

          <section class="group">
            <h3 class="section-title">Outils</h3>
            <label class="check">
              <input v-model="form.mise" type="checkbox" />
              Installer les versions d’outils du projet avec mise
            </label>
            <p class="hint">{{ MISE_HINT }}</p>
            <label class="check">
              <input v-model="form.android" type="checkbox" />
              Installer le SDK Android
            </label>
            <p class="hint">
              {{ ANDROID_HINT }} En l’activant, vous acceptez les
              <a :href="ANDROID_SDK_LICENSE_URL" target="_blank" rel="noopener"
                >licences du SDK Android</a
              >.
            </p>
          </section>

          <section class="group">
            <h3 class="section-title">Commits et PR</h3>
            <ProjectGitFields v-model="form.git" id-prefix="new" />
            <p class="hint">{{ GIT_HINT }}</p>
          </section>

          <div class="actions">
            <button
              type="submit"
              class="btn btn-primary btn-lg"
              :disabled="saving || !canCreate"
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
          </div>
          <p v-if="error" class="error-text" role="alert">{{ error }}</p>
        </form>
      </aside>
    </div>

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
.subtitle {
  font-size: 14px;
  color: var(--subtle);
}
.meta,
.small,
.hint {
  font-size: 12px;
  color: var(--subtle);
}
.hint {
  margin: 0;
  font-size: 13px;
}

/* ── Liste ── */
.list {
  flex: 999 1 480px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.project {
  position: relative;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  transition: border-color 0.15s;
}
.project:hover {
  border-color: var(--subtle);
}
.project.selected {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}
.project-head {
  display: flex;
  align-items: center;
  gap: 12px;
}
/* Toute la carte sélectionne le projet ; le lien du tableau reste au-dessus. */
.project-select {
  position: absolute;
  inset: 0;
  border: 0;
  border-radius: inherit;
  background: transparent;
  cursor: pointer;
}
.project-title {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 12px;
}
.name {
  font-size: 17px;
  font-weight: 600;
}
.board-link {
  position: relative;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.steps {
  margin: 0;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.step {
  min-width: 0;
  padding: 8px 10px;
  border-radius: var(--radius);
  background: var(--surface-subtle);
}
.step dt {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--subtle);
}
.step dd {
  margin: 2px 0 0;
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ── Panneau ── */
.panel {
  flex: 1 1 400px;
  min-width: 0;
  scroll-margin-top: 16px;
}
.panel-form {
  display: flex;
  flex-direction: column;
}
.panel-head {
  padding: 20px 24px 16px;
  border-bottom: 1px solid var(--border);
}
.panel-title {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.panel-title h2 {
  margin: 0;
  font-size: 17px;
}
.panel-title .mono {
  overflow-wrap: anywhere;
}
.group {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 20px 24px;
  border-bottom: 1px solid var(--border-soft);
}
.group-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 20px 24px 0;
}
.panel-form > .error-text {
  margin: 12px 24px 0;
}
.panel-form > :last-child {
  margin-bottom: 20px;
}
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
  .project {
    transition: none;
  }
}
@media (max-width: 720px) {
  .steps {
    grid-template-columns: minmax(0, 1fr);
  }
  .group,
  .panel-head {
    padding-left: 16px;
    padding-right: 16px;
  }
  .actions {
    padding: 16px 16px 0;
  }
}
</style>
