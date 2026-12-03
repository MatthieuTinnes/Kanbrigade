<script setup lang="ts">
import {
  AGENT_LABELS,
  DEFAULT_PROJECT_GIT,
  DEFAULT_ROLE_MODELS,
  templateWorkflow,
  workflowRoles,
  type DefaultAgents,
  type RepoVisibility,
  type RoleEfforts,
  type RoleModels,
  type TicketStoreKind,
  type WorkflowTemplateId,
} from '@kanbrigade/shared'
import { computed, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import ProjectGitFields from '@/components/ProjectGitFields.vue'
import ProjectToolsFields from '@/components/ProjectToolsFields.vue'
import RepoPicker from '@/components/RepoPicker.vue'
import StepAgentsFields from '@/components/StepAgentsFields.vue'
import WorkflowTemplates from '@/components/WorkflowTemplates.vue'
import { devToolName, profileOf, roleLabel, ticketStoreLabel } from '@/lib/labels'
import { useHarnessesStore } from '@/stores/harnesses'
import { useProjectsStore } from '@/stores/projects'

const router = useRouter()
const projects = useProjectsStore()
const harnesses = useHarnessesStore()
const { t } = useI18n()

onMounted(() => void harnesses.ensure().catch(() => undefined))

// ── Steps: free to visit, only the first one is required ──

const STEPS = ['repo', 'tickets', 'workflow', 'options'] as const
const step = ref(0)
const isLast = computed(() => step.value === STEPS.length - 1)

// ── Form ──

const form = reactive({
  repoUrl: '',
  /** Empty: the repository's default branch. */
  defaultBranch: '',
  ticketStore: 'kanbrigade' as TicketStoreKind,
  template: 'standard' as WorkflowTemplateId,
  /** Harness of each profile; absent: the profile's, else the first installed. */
  defaultAgents: {} as DefaultAgents,
  models: { ...DEFAULT_ROLE_MODELS } as RoleModels,
  efforts: {} as RoleEfforts,
  mise: false,
  git: { ...DEFAULT_PROJECT_GIT },
  android: false,
  autoRun: false,
})
const workflow = computed(() => templateWorkflow(form.template))
/** Profiles the chosen workflow launches. */
const roles = computed(() => workflowRoles(workflow.value))

/** Harness of a profile in the summary: the chosen one, the profile's, or the first installed. */
function harnessOf(role: string) {
  return form.defaultAgents[role] ?? profileOf(role)?.harness ?? harnesses.ready[0] ?? 'claude'
}
/** Existing repository to clone, or new repository created on the forge. */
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

/** Name accepted by GitHub and GitLab. Checked here: the field is hidden outside the first step. */
const REPO_NAME = /^[\w.-]+$/
const repoNameInvalid = computed(
  () => Boolean(repo.name.trim()) && !REPO_NAME.test(repo.name.trim()),
)

const canCreate = computed(() =>
  mode.value === 'existing'
    ? Boolean(form.repoUrl.trim())
    : Boolean(repo.name.trim()) && !repoNameInvalid.value,
)

const VISIBILITIES: RepoVisibility[] = ['private', 'internal', 'public']

/** Enter in a field goes to the next step; only the create button creates the project. */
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
    const { ticketStore, models, efforts, mise, android, git, autoRun } = form
    // Only the profiles of the chosen workflow.
    const defaultAgents = Object.fromEntries(roles.value.map((role) => [role, harnessOf(role)]))
    const common = {
      ticketStore,
      workflow: workflow.value,
      defaultAgents,
      models,
      efforts,
      mise,
      git,
      android,
      autoRun,
    }
    const project =
      mode.value === 'existing'
        ? await projects.create({
            ...common,
            repoUrl: form.repoUrl.trim(),
            defaultBranch: form.defaultBranch.trim() || undefined,
          })
        : await projects.createRepository({
            ...repo,
            name: repo.name.trim(),
            namespace: repo.namespace.trim() || undefined,
            description: repo.description.trim() || undefined,
            ...common,
          })
    await router.push({ name: 'board', params: { projectId: project.id } })
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    saving.value = false
  }
}

// ── Summary ──

const FORGE_LABELS = { github: 'GitHub', gitlab: 'GitLab' }

const repoSummary = computed(() => {
  if (mode.value === 'existing') return form.repoUrl.trim().replace(/^https:\/\//, '') || '—'
  const path = [repo.namespace.trim(), repo.name.trim()].filter(Boolean).join('/')
  const forge = FORGE_LABELS[repo.forge]
  return path ? t('projectNew.newRepoPath', { forge, path }) : t('projectNew.newRepo', { forge })
})

const toolsSummary = computed(
  () =>
    [form.mise && devToolName('mise'), form.android && devToolName('android-sdk')]
      .filter(Boolean)
      .join(', ') || t('common.none'),
)

const gitSummary = computed(() =>
  Object.values(form.git).some(Boolean) ? t('projectNew.gitOwn') : t('projectNew.gitApp'),
)

const ctaLabel = computed(() => {
  if (saving.value) return mode.value === 'new' ? t('projectNew.creating') : t('projectNew.adding')
  return mode.value === 'new' ? t('projectNew.createRepo') : t('projectNew.clone')
})
</script>

<template>
  <div>
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope">{{ $t('sidebar.allProjects') }}</span>
        <RouterLink :to="{ name: 'projects' }">{{ $t('nav.projects') }}</RouterLink>
        <span aria-hidden="true">/</span>
        <span>{{ $t('sidebar.newProject') }}</span>
      </nav>
      <div class="row">
        <h1>{{ $t('sidebar.newProject') }}</h1>
        <span class="subtitle">{{ $t('projectNew.subtitle') }}</span>
        <span class="spacer"></span>
        <RouterLink :to="{ name: 'projects' }" class="btn">{{ $t('common.cancel') }}</RouterLink>
      </div>
    </header>

    <form class="page-body" @submit.prevent="onSubmit">
      <nav :aria-label="$t('projectNew.steps')" class="stepper">
        <ol>
          <li v-for="(s, i) in STEPS" :key="s">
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
                <span class="step-title">{{ $t(`projectNew.step.${s}.title`) }}</span>
                <span class="step-desc">{{ $t(`projectNew.step.${s}.desc`) }}</span>
              </span>
            </button>
          </li>
        </ol>
      </nav>

      <section class="card main" aria-labelledby="step-title">
        <div class="main-head">
          <p class="step-count">
            {{ $t('projectNew.stepCount', { n: step + 1, total: STEPS.length }) }}
          </p>
          <h2 id="step-title">{{ $t(`projectNew.step.${STEPS[step]!}.heading`) }}</h2>
        </div>

        <!-- The steps stay mounted: the input and the list of repositories are kept. -->
        <div v-show="step === 0" class="main-body">
          <div role="group" :aria-label="$t('projectNew.repoType')" class="segmented">
            <button type="button" :aria-pressed="mode === 'existing'" @click="mode = 'existing'">
              {{ $t('projectNew.existing') }}
            </button>
            <button type="button" :aria-pressed="mode === 'new'" @click="mode = 'new'">
              {{ $t('projectNew.new') }}
            </button>
          </div>
          <template v-if="mode === 'new'">
            <div class="grid">
              <div class="field">
                <label for="forge">{{ $t('projectNew.forge') }}</label>
                <select id="forge" v-model="repo.forge" class="input">
                  <option value="github">GitHub</option>
                  <option value="gitlab">GitLab</option>
                </select>
              </div>
              <div class="field">
                <label for="namespace">
                  {{
                    repo.forge === 'github' ? $t('projectNew.organization') : $t('projectNew.group')
                  }}
                  <span class="optional">· {{ $t('projectNew.optional') }}</span>
                </label>
                <input
                  id="namespace"
                  v-model="repo.namespace"
                  class="input mono"
                  type="text"
                  :placeholder="
                    repo.forge === 'github'
                      ? $t('projectNew.organizationPlaceholder')
                      : $t('projectNew.groupPlaceholder')
                  "
                />
                <span class="hint">{{ $t('projectNew.namespaceHint') }}</span>
              </div>
              <div class="field">
                <label for="repo-name">{{ $t('projectNew.repoName') }}</label>
                <input
                  id="repo-name"
                  v-model="repo.name"
                  class="input mono"
                  type="text"
                  :placeholder="$t('projectNew.repoNamePlaceholder')"
                  :aria-invalid="repoNameInvalid"
                  aria-describedby="repo-name-hint"
                />
                <span id="repo-name-hint" class="hint" :class="{ invalid: repoNameInvalid }">
                  {{ $t('projectNew.repoNameHint') }}
                </span>
              </div>
              <div class="field">
                <label for="repo-desc"
                  >{{ $t('editor.description') }}
                  <span class="optional">· {{ $t('projectNew.optional') }}</span></label
                >
                <input id="repo-desc" v-model="repo.description" class="input" type="text" />
              </div>
            </div>
            <fieldset>
              <legend>{{ $t('projectNew.visibility') }}</legend>
              <div class="choices">
                <label v-for="v in VISIBILITIES" :key="v" class="choice">
                  <input v-model="repo.visibility" type="radio" name="visibility" :value="v" />
                  <span class="choice-text">
                    <span class="choice-title">{{ $t(`projectNew.visibilities.${v}.title`) }}</span>
                    <span class="choice-desc">{{ $t(`projectNew.visibilities.${v}.desc`) }}</span>
                  </span>
                </label>
              </div>
            </fieldset>
            <p class="hint">{{ $t('projectNew.createdWithToken') }}</p>
          </template>
          <template v-else>
            <RepoPicker @select="form.repoUrl = $event.repoUrl" />
            <div class="field">
              <label for="repo">{{ $t('projectNew.repoUrl') }}</label>
              <input
                id="repo"
                v-model="form.repoUrl"
                class="input mono"
                type="text"
                :placeholder="$t('projectNew.repoUrlPlaceholder')"
              />
              <span class="hint">
                {{ $t('projectNew.repoUrlHint') }}
              </span>
            </div>
            <div class="field">
              <label for="branch"
                >{{ $t('projectNew.branch') }}
                <span class="optional">· {{ $t('projectNew.optional') }}</span></label
              >
              <input
                id="branch"
                v-model="form.defaultBranch"
                class="input mono"
                type="text"
                :placeholder="$t('projectNew.branchPlaceholder')"
              />
              <span class="hint">{{ $t('projectNew.branchHint') }}</span>
            </div>
          </template>
        </div>

        <div v-show="step === 1" class="main-body">
          <p class="notice">
            <AppIcon name="lock" :size="18" :stroke-width="2" />
            {{ $t('projectNew.storeFinal') }}
          </p>
          <fieldset>
            <legend class="visually-hidden">{{ $t('projectNew.storeLegend') }}</legend>
            <label class="choice">
              <input v-model="form.ticketStore" type="radio" name="store" value="kanbrigade" />
              <span class="choice-text">
                <span class="choice-title">{{ $t('ticketStore.kanbrigade') }}</span>
                <span class="choice-desc">{{ $t('projectForm.storeKanbrigade') }}</span>
              </span>
            </label>
            <label class="choice">
              <input v-model="form.ticketStore" type="radio" name="store" value="repo" />
              <span class="choice-text">
                <span class="choice-title">{{ $t('projectForm.storeRepoTitle') }}</span>
                <i18n-t
                  keypath="projectForm.storeRepo"
                  tag="span"
                  class="choice-desc"
                  scope="global"
                >
                  <template #folder><code>.kanban/</code></template>
                </i18n-t>
              </span>
            </label>
          </fieldset>
        </div>

        <div v-show="step === 2" class="main-body">
          <p class="hint">{{ $t('projectNew.workflowHint') }}</p>
          <fieldset>
            <legend>{{ $t('projectNew.template') }}</legend>
            <WorkflowTemplates v-model="form.template" name="new-template" />
          </fieldset>
          <h3 class="section-title">{{ $t('projectNew.agentsTitle') }}</h3>
          <StepAgentsFields
            v-if="roles.length"
            v-model:agents="form.defaultAgents"
            v-model:models="form.models"
            v-model:efforts="form.efforts"
            id-prefix="new"
            :roles="roles"
          />
          <p v-else class="hint">{{ $t('projectNew.noAgent') }}</p>
          <label v-if="roles.length" class="check">
            <input v-model="form.autoRun" type="checkbox" />
            <span>
              {{ $t('projectForm.autoRun') }}
              <span class="hint block">{{ $t('projectNew.autoRunHint') }}</span>
            </span>
          </label>
        </div>

        <div v-show="step === 3" class="main-body">
          <p class="hint">
            {{ $t('projectNew.optionsHint') }}
          </p>
          <h3 class="section-title">{{ $t('projectForm.tools') }}</h3>
          <ProjectToolsFields v-model:mise="form.mise" v-model:android="form.android" />
          <h3 class="section-title">{{ $t('projectForm.commits') }}</h3>
          <ProjectGitFields v-model="form.git" id-prefix="new" />
          <p class="hint">
            {{ $t('projectForm.gitHint') }}
          </p>
        </div>

        <div class="main-foot">
          <button type="button" class="btn btn-lg" :disabled="step === 0" @click="step--">
            {{ $t('common.back') }}
          </button>
          <span class="spacer"></span>
          <button v-if="!isLast" type="submit" class="btn btn-lg next" data-next>
            {{ $t('onboarding.continue') }}
          </button>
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
        <h2 id="summary-title" class="section-title">{{ $t('projectNew.summary') }}</h2>
        <dl class="facts">
          <dt>{{ $t('projectNew.repo') }}</dt>
          <dd class="mono small">{{ repoSummary }}</dd>
          <template v-if="mode === 'existing'">
            <dt>{{ $t('run.branch') }}</dt>
            <dd>{{ form.defaultBranch.trim() || $t('projectNew.defaultBranch') }}</dd>
          </template>
          <dt>{{ $t('projectNew.tickets') }}</dt>
          <dd>{{ ticketStoreLabel(form.ticketStore) }}</dd>
          <dt>{{ $t('projectNew.workflow') }}</dt>
          <dd>
            {{
              $t('projectNew.workflowSummary', {
                name: $t(`workflowTemplates.${form.template}.name`),
                n: workflow.columns.length,
              })
            }}
          </dd>
          <template v-for="role in roles" :key="role">
            <dt>{{ roleLabel(role) }}</dt>
            <dd>{{ AGENT_LABELS[harnessOf(role)] }}</dd>
          </template>
          <dt>{{ $t('projectNew.launch') }}</dt>
          <dd>{{ form.autoRun ? $t('projectNew.automatic') : $t('projectNew.manual') }}</dd>
          <dt>{{ $t('projectForm.tools') }}</dt>
          <dd>{{ toolsSummary }}</dd>
          <dt>{{ $t('projectNew.commits') }}</dt>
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
          {{ $t('projectNew.summaryHint') }}
        </p>
        <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      </aside>
    </form>
  </div>
</template>

<style scoped>
.hint.block {
  display: block;
}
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

/* ── Steps ── */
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

/* ── Current step ── */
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

/* ── Summary ── */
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
