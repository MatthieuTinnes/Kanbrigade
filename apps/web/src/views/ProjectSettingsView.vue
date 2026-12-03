<script setup lang="ts">
import {
  CHAT_ROLE,
  DEFAULT_AGENT_PROMPTS,
  DEFAULT_ARCHIVE_AFTER_DAYS,
  DEFAULT_PROJECT_GIT,
  DEFAULT_PROJECT_PREVIEW,
  DEFAULT_ROLE_MODELS,
  DEFAULT_WORKFLOW,
  workflowRoles,
  type ColumnId,
  type McpActivations,
  type SkillActivations,
  type DefaultAgents,
  type ProjectSummary,
  type RoleEfforts,
  type Workflow,
} from '@kanbrigade/shared'
import { computed, onMounted, reactive, ref, toRaw, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import AgentPromptsFields from '@/components/AgentPromptsFields.vue'
import AppIcon from '@/components/AppIcon.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import McpActivationFields from '@/components/McpActivationFields.vue'
import ProjectGitFields from '@/components/ProjectGitFields.vue'
import ProjectPreviewFields from '@/components/ProjectPreviewFields.vue'
import ProjectToolsFields from '@/components/ProjectToolsFields.vue'
import SkillActivationFields from '@/components/SkillActivationFields.vue'
import StepAgentsFields from '@/components/StepAgentsFields.vue'
import WorkflowEditor from '@/components/WorkflowEditor.vue'
import { ticketStoreLabel } from '@/lib/labels'
import { resolveMoves } from '@/lib/workflow'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'
import { useSkillsStore } from '@/stores/skills'
import { useTicketsStore } from '@/stores/tickets'

const props = defineProps<{ projectId: string }>()

const router = useRouter()
const projects = useProjectsStore()
const confirmDelete = useTemplateRef<InstanceType<typeof ConfirmDialog>>('confirmDelete')

const settings = useSettingsStore()
const skills = useSkillsStore()
const tickets = useTicketsStore()
const { t } = useI18n()

onMounted(() => {
  void settings.ensure()
  if (!skills.loaded) void skills.load()
})

const project = computed(() => projects.byId(props.projectId))

// The workflow editor counts the tickets of each column.
watch(
  () => project.value?.status,
  (status) => {
    if (status === 'ready') void tickets.load(props.projectId).catch(() => undefined)
  },
  { immediate: true },
)

/** Tickets per column, archived ones included: they move with their column. */
const counts = computed(() => {
  const result: Record<ColumnId, number> = {}
  for (const ticket of tickets.list(props.projectId)) {
    result[ticket.status] = (result[ticket.status] ?? 0) + 1
  }
  return result
})

// Project deleted (here or elsewhere): back to the list.
watch(
  () => projects.loaded && !project.value,
  (missing) => {
    if (missing) void router.replace({ name: 'projects' })
  },
  { immediate: true },
)

// ── Form ──

const edit = reactive({
  name: '',
  defaultBranch: '',
  workflow: structuredClone(DEFAULT_WORKFLOW) as Workflow,
  defaultAgents: {} as DefaultAgents,
  models: { ...DEFAULT_ROLE_MODELS },
  efforts: {} as RoleEfforts,
  mise: false,
  git: { ...DEFAULT_PROJECT_GIT },
  agentPrompts: { ...DEFAULT_AGENT_PROMPTS },
  mcpServers: {} as McpActivations,
  skills: {} as SkillActivations,
  android: false,
  preview: structuredClone(DEFAULT_PROJECT_PREVIEW),
  autoRun: false,
  archiveAfterDays: DEFAULT_ARCHIVE_AFTER_DAYS,
})
/** Where the tickets of the removed columns go, sent with the workflow. */
const moves = ref<Record<ColumnId, ColumnId>>({})
/** Profiles the edited workflow launches, then the chat agent for the MCP servers and skills. */
const roles = computed(() => workflowRoles(edit.workflow))
const toolRoles = computed(() => [...roles.value, CHAT_ROLE])
/** Saved values, to know whether the form changed. */
const original = ref<string>()
const error = ref<string>()
const saving = ref(false)
const saved = ref(false)

function reset(p: ProjectSummary) {
  Object.assign(edit, {
    name: p.name,
    defaultBranch: p.defaultBranch,
    workflow: structuredClone(toRaw(p.workflow)),
    defaultAgents: { ...p.defaultAgents },
    models: { ...p.models },
    efforts: { ...p.efforts },
    mise: p.mise,
    git: { ...p.git },
    agentPrompts: { ...p.agentPrompts },
    mcpServers: structuredClone(toRaw(p.mcpServers)),
    skills: structuredClone(toRaw(p.skills)),
    android: p.android,
    preview: structuredClone(toRaw(p.preview)),
    autoRun: p.autoRun,
    archiveAfterDays: p.archiveAfterDays,
  })
  moves.value = {}
  original.value = JSON.stringify(edit)
}

// Starts again from the project when another one opens, not on each update from the server.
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

// Changed elsewhere (by the chat agent, say): the form follows while nothing is being edited.
watch(
  () => project.value,
  (p) => {
    if (p && !dirty.value && !saving.value) reset(p)
  },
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
    const workflowChanged = JSON.stringify(edit.workflow) !== JSON.stringify(p.workflow)
    await projects.update(p.id, {
      ...edit,
      name: edit.name.trim(),
      defaultBranch: edit.defaultBranch.trim(),
      ...(workflowChanged
        ? { columnMoves: resolveMoves(moves.value, edit.workflow) }
        : { workflow: undefined }),
    })
    moves.value = {}
    // A template may have brought its profiles into the library.
    if (workflowChanged) void settings.load()
    original.value = JSON.stringify(edit)
    saved.value = true
    setTimeout(() => (saved.value = false), 2500)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    saving.value = false
  }
}

/** Project being deleted: stays shown in the dialog until it closes. */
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

const SECTIONS = computed(() => [
  { id: 'general', label: t('projectSettings.general') },
  { id: 'workflow', label: t('workflow.title') },
  { id: 'agents', label: t('projectSettings.agents') },
  { id: 'mcp', label: t('mcpServers.title') },
  { id: 'skills', label: t('skills.title') },
  { id: 'tools', label: t('projectForm.tools') },
  { id: 'preview', label: t('preview.title') },
  { id: 'git', label: t('projectForm.commits') },
  { id: 'danger', label: t('projectSettings.danger') },
])
</script>

<template>
  <div v-if="project">
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope scope-project">{{ $t('sidebar.project') }}</span>
        <RouterLink :to="{ name: 'board', params: { projectId } }">{{ project.name }}</RouterLink>
        <span aria-hidden="true">/</span>
        <span>{{ $t('sidebar.projectSettings') }}</span>
      </nav>
      <div class="row">
        <h1>{{ $t('sidebar.projectSettingsTitle') }}</h1>
        <span class="spacer"></span>
        <template v-if="dirty">
          <span class="chip chip-warn" role="status">
            <span class="dot" aria-hidden="true"></span>{{ $t('common.unsaved') }}
          </span>
          <button type="button" class="btn" :disabled="saving" @click="discard">
            {{ $t('common.cancel') }}
          </button>
        </template>
        <span v-else-if="saved" class="ok-text" role="status">{{
          $t('projectSettings.saved')
        }}</span>
        <button
          type="submit"
          form="project-settings"
          class="btn btn-primary"
          :disabled="saving || !dirty"
          :aria-busy="saving"
        >
          {{ $t('common.save') }}
        </button>
      </div>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    </header>

    <form id="project-settings" class="page-body" @submit.prevent="save">
      <nav :aria-label="$t('projectSettings.sections')" class="sections">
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
            <h2 id="general-title">{{ $t('projectSettings.general') }}</h2>
            <p class="hint">{{ $t('projectSettings.generalHint') }}</p>
          </div>
          <div class="grid">
            <div class="field">
              <label for="edit-name">{{ $t('projectSettings.name') }}</label>
              <input id="edit-name" v-model="edit.name" class="input" type="text" required />
            </div>
            <div class="field">
              <label for="edit-branch">{{ $t('projectNew.branch') }}</label>
              <input
                id="edit-branch"
                v-model="edit.defaultBranch"
                class="input mono"
                type="text"
                required
              />
            </div>
            <div class="field">
              <label for="edit-archive">{{ $t('projectSettings.archiveAfterDays') }}</label>
              <input
                id="edit-archive"
                v-model.number="edit.archiveAfterDays"
                class="input"
                type="number"
                min="0"
                max="3650"
                step="1"
                required
              />
              <p class="hint">{{ $t('projectSettings.archiveAfterDaysHint') }}</p>
            </div>
          </div>
          <dl class="facts fixed">
            <dt>{{ $t('projectNew.repo') }}</dt>
            <dd class="mono small">{{ project.repoUrl }}</dd>
            <dt>{{ $t('projectNew.tickets') }}</dt>
            <dd class="fixed-value">
              {{ ticketStoreLabel(project.ticketStore) }}
              <span class="chip chip-outline">
                <AppIcon name="lock" :size="12" :stroke-width="2.25" />
                {{ $t('projectSettings.chosenAtCreation') }}
              </span>
            </dd>
          </dl>
        </section>

        <section id="workflow" class="card panel" aria-labelledby="workflow-title">
          <div class="panel-head">
            <h2 id="workflow-title">{{ $t('workflow.title') }}</h2>
            <p class="hint">{{ $t('workflow.hint') }}</p>
          </div>
          <WorkflowEditor
            v-model="edit.workflow"
            v-model:moves="moves"
            id-prefix="edit"
            :saved-ids="project.workflow.columns.map((c) => c.id)"
            :counts="counts"
          />
          <label class="check">
            <input v-model="edit.autoRun" type="checkbox" />
            {{ $t('projectForm.autoRun') }}
          </label>
        </section>

        <section id="agents" class="card panel" aria-labelledby="agents-title">
          <div class="panel-head">
            <h2 id="agents-title">{{ $t('projectSettings.agents') }}</h2>
            <p class="hint">{{ $t('projectSettings.agentsHint') }}</p>
          </div>
          <StepAgentsFields
            v-model:agents="edit.defaultAgents"
            v-model:models="edit.models"
            v-model:efforts="edit.efforts"
            id-prefix="edit"
            :roles="roles"
          />
          <div class="panel-head">
            <h3>{{ $t('projectSettings.prompts') }}</h3>
            <i18n-t keypath="projectSettings.promptsHint" tag="p" class="hint" scope="global">
              <template #settings>
                <RouterLink :to="{ name: 'settings', hash: '#agents' }">{{
                  $t('projectSettings.promptsLink')
                }}</RouterLink>
              </template>
            </i18n-t>
          </div>
          <AgentPromptsFields v-model="edit.agentPrompts" id-prefix="edit" :roles="roles" />
        </section>

        <section id="mcp" class="card panel" aria-labelledby="mcp-title">
          <div class="panel-head">
            <h2 id="mcp-title">{{ $t('mcpServers.title') }}</h2>
            <p class="hint">{{ $t('mcpServers.projectHint') }}</p>
          </div>
          <McpActivationFields
            v-model="edit.mcpServers"
            id-prefix="edit"
            :catalog="settings.settings?.mcpServers ?? []"
            :roles="toolRoles"
          />
        </section>

        <section id="skills" class="card panel" aria-labelledby="skills-title">
          <div class="panel-head">
            <h2 id="skills-title">{{ $t('skills.title') }}</h2>
            <p class="hint">{{ $t('skills.projectHint') }}</p>
          </div>
          <SkillActivationFields
            v-model="edit.skills"
            id-prefix="edit"
            :library="skills.list"
            :roles="toolRoles"
          />
        </section>

        <section id="tools" class="card panel" aria-labelledby="tools-title">
          <div class="panel-head">
            <h2 id="tools-title">{{ $t('projectForm.tools') }}</h2>
            <p class="hint">{{ $t('projectSettings.toolsHint') }}</p>
          </div>
          <ProjectToolsFields v-model:mise="edit.mise" v-model:android="edit.android" />
        </section>

        <section id="preview" class="card panel" aria-labelledby="preview-title">
          <div class="panel-head">
            <h2 id="preview-title">{{ $t('preview.title') }}</h2>
            <p class="hint">{{ $t('projectSettings.previewHint') }}</p>
          </div>
          <ProjectPreviewFields v-model="edit.preview" id-prefix="edit" />
        </section>

        <section id="git" class="card panel" aria-labelledby="git-title">
          <div class="panel-head">
            <h2 id="git-title">{{ $t('projectForm.commits') }}</h2>
            <i18n-t keypath="projectSettings.gitHint" tag="p" class="hint" scope="global">
              <template #settings>
                <RouterLink :to="{ name: 'settings', hash: '#git' }">{{
                  $t('projectSettings.gitLink')
                }}</RouterLink>
              </template>
            </i18n-t>
          </div>
          <ProjectGitFields v-model="edit.git" id-prefix="edit" />
        </section>

        <section id="danger" class="card panel danger-zone" aria-labelledby="danger-title">
          <div class="danger-text">
            <h2 id="danger-title">{{ $t('projectSettings.delete') }}</h2>
            <p class="hint">{{ $t('projectSettings.deleteHint') }}</p>
          </div>
          <button type="button" class="btn btn-danger" @click="askDelete">
            {{ $t('projectSettings.deleteButton') }}
          </button>
        </section>
      </div>
    </form>

    <ConfirmDialog
      ref="confirmDelete"
      :title="$t('projectSettings.deleteTitle')"
      :confirm-label="$t('projectSettings.delete')"
      :action="remove"
    >
      <i18n-t keypath="projectSettings.deleteBody" tag="p" scope="global">
        <template #name>
          <strong>{{ toDelete?.name }}</strong>
        </template>
      </i18n-t>
      <ul>
        <li>{{ $t('projectSettings.deleteItems.board') }}</li>
        <li>{{ $t('projectSettings.deleteItems.history') }}</li>
        <li>{{ $t('projectSettings.deleteItems.clone') }}</li>
        <li>{{ $t('projectSettings.deleteItems.apks') }}</li>
      </ul>
      <p>{{ $t('projectSettings.deleteRemote') }}</p>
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
