<script setup lang="ts">
import {
  AGENT_LABELS,
  DEFAULT_PROJECT_GIT,
  DEFAULT_ROLE_MODELS,
  ROLE_LABELS,
  type AutoReview,
  type DefaultAgents,
  type RepoVisibility,
  type RoleModels,
  type TicketStoreKind,
} from '@kanbrigade/shared'
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import AutoReviewField from '@/components/AutoReviewField.vue'
import ProjectGitFields from '@/components/ProjectGitFields.vue'
import ProjectToolsFields from '@/components/ProjectToolsFields.vue'
import RepoPicker from '@/components/RepoPicker.vue'
import StepAgentsFields from '@/components/StepAgentsFields.vue'
import { TICKET_STORE_LABELS } from '@/lib/labels'
import { useHarnessesStore } from '@/stores/harnesses'
import { useProjectsStore } from '@/stores/projects'

const router = useRouter()
const projects = useProjectsStore()
const harnesses = useHarnessesStore()

onMounted(async () => {
  await harnesses.ensure()
  // Le premier harnais installé pour chaque étape.
  const first = harnesses.ready[0]
  if (first) form.defaultAgents = { spec: first, dev: first, review: first }
})

// ── Étapes : libres d'accès, seules la première est requise ──

const STEPS = [
  { title: 'Dépôt', desc: 'Cloner ou créer', heading: 'Quel dépôt ?' },
  { title: 'Tickets', desc: 'Où les ranger', heading: 'Où ranger les tickets ?' },
  { title: 'Agents', desc: 'Agent et modèle par étape', heading: 'Quels agents par étape ?' },
  { title: 'Options', desc: 'Facultatif', heading: 'Outils, commits et PR' },
]
const step = ref(0)
const isLast = computed(() => step.value === STEPS.length - 1)

// ── Formulaire ──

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

/** Nom accepté par GitHub et GitLab. Vérifié ici : le champ est masqué hors de la première étape. */
const REPO_NAME = /^[\w.-]+$/
const repoNameInvalid = computed(
  () => Boolean(repo.name.trim()) && !REPO_NAME.test(repo.name.trim()),
)

const canCreate = computed(() =>
  mode.value === 'existing'
    ? Boolean(form.repoUrl.trim())
    : Boolean(repo.name.trim()) && !repoNameInvalid.value,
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

/** Entrée dans un champ passe à l'étape suivante ; seul le bouton de création crée le projet. */
function onSubmit(event: SubmitEvent) {
  if ((event.submitter as HTMLElement | null)?.dataset.next !== undefined) {
    step.value = Math.min(step.value + 1, STEPS.length - 1)
    return
  }
  void create()
}

async function create() {
  if (!canCreate.value) {
    step.value = 0
    return
  }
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
    await router.push({ name: 'board', params: { projectId: project.id } })
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    saving.value = false
  }
}

// ── Récapitulatif ──

const FORGE_LABELS = { github: 'GitHub', gitlab: 'GitLab' }

const repoSummary = computed(() => {
  if (mode.value === 'existing') return form.repoUrl.trim().replace(/^https:\/\//, '') || '—'
  const path = [repo.namespace.trim(), repo.name.trim()].filter(Boolean).join('/')
  return `Nouveau dépôt ${FORGE_LABELS[repo.forge]}${path ? ` : ${path}` : ''}`
})

const toolsSummary = computed(
  () => [form.mise && 'mise', form.android && 'SDK Android'].filter(Boolean).join(', ') || 'Aucun',
)

const gitSummary = computed(() =>
  Object.values(form.git).some(Boolean) ? 'Propres au projet' : 'Réglages de l’application',
)

const ctaLabel = computed(() => {
  if (saving.value) return mode.value === 'new' ? 'Création du dépôt…' : 'Ajout du projet…'
  return mode.value === 'new' ? 'Créer le dépôt et le tableau' : 'Cloner et créer le tableau'
})
</script>

<template>
  <div>
    <header class="page-header">
      <nav aria-label="Fil d’Ariane" class="breadcrumb">
        <span class="scope">Tous les projets</span>
        <RouterLink :to="{ name: 'projects' }">Projets</RouterLink>
        <span aria-hidden="true">/</span>
        <span>Nouveau projet</span>
      </nav>
      <div class="row">
        <h1>Nouveau projet</h1>
        <span class="subtitle">Un dépôt git, un tableau</span>
        <span class="spacer"></span>
        <RouterLink :to="{ name: 'projects' }" class="btn">Annuler</RouterLink>
      </div>
    </header>

    <form class="page-body" @submit.prevent="onSubmit">
      <nav aria-label="Étapes de création" class="stepper">
        <ol>
          <li v-for="(s, i) in STEPS" :key="s.title">
            <button
              type="button"
              class="step"
              :class="{ current: i === step, done: i < step }"
              :aria-current="i === step ? 'step' : undefined"
              @click="step = i"
            >
              <span class="step-num" aria-hidden="true">
                <AppIcon v-if="i < step" name="check" :size="14" :stroke-width="3" />
                <template v-else>{{ i + 1 }}</template>
              </span>
              <span class="step-text">
                <span class="step-title">{{ s.title }}</span>
                <span class="step-desc">{{ s.desc }}</span>
              </span>
            </button>
          </li>
        </ol>
      </nav>

      <section class="card main" aria-labelledby="step-title">
        <div class="main-head">
          <p class="step-count">Étape {{ step + 1 }} sur {{ STEPS.length }}</p>
          <h2 id="step-title">{{ STEPS[step]!.heading }}</h2>
        </div>

        <!-- Les étapes restent montées : on garde la saisie et la liste des dépôts. -->
        <div v-show="step === 0" class="main-body">
          <div role="group" aria-label="Type de dépôt" class="segmented mode">
            <button type="button" :aria-pressed="mode === 'existing'" @click="mode = 'existing'">
              Dépôt existant
            </button>
            <button type="button" :aria-pressed="mode === 'new'" @click="mode = 'new'">
              Nouveau dépôt
            </button>
          </div>
          <template v-if="mode === 'new'">
            <div class="grid">
              <div class="field">
                <label for="forge">Forge</label>
                <select id="forge" v-model="repo.forge" class="input">
                  <option value="github">GitHub</option>
                  <option value="gitlab">GitLab</option>
                </select>
              </div>
              <div class="field">
                <label for="namespace">
                  {{ repo.forge === 'github' ? 'Organisation' : 'Groupe' }}
                  <span class="optional">· facultatif</span>
                </label>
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
                  :aria-invalid="repoNameInvalid"
                  aria-describedby="repo-name-hint"
                />
                <span id="repo-name-hint" class="hint" :class="{ invalid: repoNameInvalid }">
                  Lettres, chiffres, points, tirets et soulignés.
                </span>
              </div>
              <div class="field">
                <label for="repo-desc"
                  >Description <span class="optional">· facultatif</span></label
                >
                <input id="repo-desc" v-model="repo.description" class="input" type="text" />
              </div>
            </div>
            <fieldset>
              <legend>Visibilité</legend>
              <div class="choices">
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
              </div>
            </fieldset>
            <p class="hint">Créé avec le jeton de Réglages › Forges et CI, puis cloné en HTTPS.</p>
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
              />
              <span class="hint">
                Remplie par la liste ci-dessus, ou à coller. GitHub ou GitLab, détecté depuis l’URL.
                Tout passe par HTTPS avec gh ou glab connecté : une URL SSH est convertie en HTTPS.
              </span>
            </div>
            <div class="field">
              <label for="branch"
                >Branche principale <span class="optional">· facultatif</span></label
              >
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
        </div>

        <div v-show="step === 1" class="main-body">
          <p class="notice">
            <AppIcon name="lock" :size="18" :stroke-width="2" />
            Ce choix est définitif : il ne pourra plus être modifié après la création du projet.
          </p>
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
        </div>

        <div v-show="step === 2" class="main-body">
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
        </div>

        <div v-show="step === 3" class="main-body">
          <p class="hint">
            Tout est facultatif ici : sans réponse, le projet reprend les réglages de l’application.
          </p>
          <h3 class="section-title">Outils</h3>
          <ProjectToolsFields v-model:mise="form.mise" v-model:android="form.android" />
          <h3 class="section-title">Commits et PR</h3>
          <ProjectGitFields v-model="form.git" id-prefix="new" />
          <p class="hint">
            Auteur, format et langue des commits et des pull requests des agents. Vide : le réglage
            de l’application (Réglages › Commits et PR), affiché en grisé.
          </p>
        </div>

        <div class="main-foot">
          <button type="button" class="btn btn-lg" :disabled="step === 0" @click="step--">
            Retour
          </button>
          <span class="spacer"></span>
          <button v-if="!isLast" type="submit" class="btn btn-lg next" data-next>Continuer</button>
          <button
            v-else
            type="submit"
            class="btn btn-primary btn-lg"
            :disabled="saving || !canCreate"
            :aria-busy="saving"
          >
            <span v-if="saving" class="spinner" aria-hidden="true"></span>
            {{ ctaLabel }}
          </button>
        </div>
      </section>

      <aside class="card summary" aria-labelledby="summary-title">
        <h2 id="summary-title" class="section-title">Récapitulatif</h2>
        <dl class="facts">
          <dt>Dépôt</dt>
          <dd class="mono small">{{ repoSummary }}</dd>
          <template v-if="mode === 'existing'">
            <dt>Branche</dt>
            <dd>{{ form.defaultBranch.trim() || 'Par défaut du dépôt' }}</dd>
          </template>
          <dt>Tickets</dt>
          <dd>{{ TICKET_STORE_LABELS[form.ticketStore] }}</dd>
          <template v-for="(label, role) in ROLE_LABELS" :key="role">
            <dt>{{ label }}</dt>
            <dd>{{ AGENT_LABELS[form.defaultAgents[role]] }}</dd>
          </template>
          <dt>Lancement</dt>
          <dd>{{ form.autoRun ? 'Automatique' : 'Manuel' }}</dd>
          <dt>Outils</dt>
          <dd>{{ toolsSummary }}</dd>
          <dt>Commits</dt>
          <dd>{{ gitSummary }}</dd>
        </dl>
        <button
          type="submit"
          class="btn btn-primary btn-lg"
          :disabled="saving || !canCreate"
          :aria-busy="saving"
        >
          <span v-if="saving" class="spinner" aria-hidden="true"></span>
          {{ ctaLabel }}
        </button>
        <p class="hint">
          Agents et options ont des valeurs par défaut : le projet peut être créé dès le dépôt
          choisi, et tout s’ajuste ensuite dans ses paramètres.
        </p>
        <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      </aside>
    </form>
  </div>
</template>

<style scoped>
.subtitle {
  font-size: 14px;
  color: var(--subtle);
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--subtle);
}
.hint.invalid {
  color: var(--danger);
}
.small {
  font-size: 12px;
}
.optional {
  font-weight: 400;
  color: var(--subtle);
}

/* ── Étapes ── */
.stepper {
  flex: 1 1 200px;
  max-width: 240px;
  min-width: 0;
}
.stepper ol {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.step {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
  min-height: 56px;
  padding: 10px 12px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  text-align: left;
}
.step:hover {
  background: var(--surface);
}
.step.current {
  background: var(--accent-soft);
}
.step-num {
  flex: 0 0 26px;
  height: 26px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 600;
  background: var(--surface);
  color: var(--muted);
  box-shadow: inset 0 0 0 1px var(--border);
}
.current .step-num {
  background: var(--accent);
  color: var(--on-accent);
  box-shadow: none;
}
.done .step-num {
  background: var(--ok-soft);
  color: var(--ok-text);
  box-shadow: none;
}
.step-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.step-title {
  font-weight: 500;
}
.current .step-title {
  font-weight: 600;
}
.step-desc {
  font-size: 12px;
  color: var(--subtle);
}

/* ── Étape courante ── */
.main {
  flex: 999 1 480px;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.main-head {
  padding: 20px 24px 16px;
  border-bottom: 1px solid var(--border);
}
.main-head h2 {
  margin: 0;
  font-size: 18px;
}
.step-count {
  margin: 0 0 4px;
  font-size: 12px;
  color: var(--subtle);
}
.main-body {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 20px 24px;
}
.mode {
  align-self: flex-start;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 16px;
}
.choices {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 8px;
}
.notice {
  margin: 0;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--radius);
  background: var(--warn-soft);
  color: var(--warn-text);
  font-size: 13px;
}
.notice svg {
  flex: 0 0 auto;
}
.main-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: auto;
  padding: 16px 24px 20px;
  border-top: 1px solid var(--border-soft);
}
.next {
  font-weight: 600;
}

/* ── Récapitulatif ── */
.summary {
  flex: 1 1 280px;
  min-width: 0;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.summary .facts {
  font-size: 13px;
}
.summary .error-text {
  margin: 0;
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
}
@media (max-width: 720px) {
  .stepper {
    max-width: none;
    flex-basis: 100%;
  }
  .stepper ol {
    flex-direction: row;
    overflow-x: auto;
  }
  .step {
    width: auto;
    flex: 0 0 auto;
  }
  .step-desc {
    display: none;
  }
  .main-head,
  .main-body,
  .main-foot {
    padding-left: 16px;
    padding-right: 16px;
  }
}
</style>
