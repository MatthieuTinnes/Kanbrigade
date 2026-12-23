<script setup lang="ts">
import {
  workflowRoles,
  AGENT_LABELS,
  type AgentRole,
  type ProjectSummary,
} from '@kanbrigade/shared'
import { computed, onMounted, ref } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import { profileOf, roleLabel } from '@/lib/labels'
import { useAutomationsStore } from '@/stores/automations'
import { useProjectsStore } from '@/stores/projects'
import { useRunsStore } from '@/stores/runs'
import { useSettingsStore } from '@/stores/settings'

const isMobile = useIsMobile()
const automations = useAutomationsStore()
const projects = useProjectsStore()
const runs = useRunsStore()
const settings = useSettingsStore()

onMounted(() => {
  void projects.fetchAll()
  void settings.ensure()
  void settings.loadModels()
})

const query = ref('')

const shown = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean)
  return projects.projects.filter((p) => {
    const text = `${p.name} ${p.repoUrl}`.toLowerCase()
    return words.every((w) => text.includes(w))
  })
})

const FORGE_LABELS = { github: 'github', gitlab: 'gitlab', other: 'git' }

/** Colors of the initials, derived from the name to stay stable. */
const AVATARS = ['avatar-accent', 'avatar-ok', 'avatar-warn']

function avatarClass(name: string): string {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return AVATARS[hash % AVATARS.length]!
}

/** "Claude", or "Claude · Opus 5.5" when the project sets the model of the profile. */
function stepLabel(p: ProjectSummary, role: AgentRole): string {
  const agent = p.defaultAgents[role] ?? profileOf(role)?.harness ?? 'claude'
  const model = p.models[role]
  return model
    ? `${AGENT_LABELS[agent]} · ${settings.modelLabel(agent, model)}`
    : AGENT_LABELS[agent]
}
</script>

<template>
  <div>
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope">{{ $t('sidebar.allProjects') }}</span>
      </nav>
      <div class="row">
        <h1>{{ $t('nav.projects') }}</h1>
        <span class="subtitle">{{ $t('projects.subtitle') }}</span>
        <span class="spacer"></span>
        <RouterLink
          v-if="isMobile && projects.projects.length"
          :to="{ name: 'automations-overview' }"
          class="btn"
        >
          <AppIcon name="bolt" :size="16" :stroke-width="1.9" />
          {{ $t('sidebar.allAutomations') }}
          <span v-if="automations.allWaiting.length" class="chip chip-warn">
            {{ automations.allWaiting.length }}
          </span>
        </RouterLink>
        <RouterLink :to="{ name: 'project-new' }" class="btn btn-primary">
          <AppIcon name="plus" :size="16" :stroke-width="2.25" />
          {{ $t('sidebar.newProject') }}
        </RouterLink>
      </div>
    </header>

    <div class="body">
      <div v-if="projects.projects.length" class="toolbar">
        <div class="search">
          <AppIcon name="search" :size="16" :stroke-width="2" />
          <label for="search-project" class="visually-hidden">{{ $t('projects.filter') }}</label>
          <input
            id="search-project"
            v-model="query"
            type="search"
            :placeholder="$t('projects.filterPlaceholder')"
          />
        </div>
        <span class="meta">
          {{ $t('projects.count', projects.projects.length) }}
          <template v-if="runs.activeCount">
            · {{ $t('projects.agentsRunning', runs.activeCount) }}
          </template>
        </span>
      </div>

      <div v-if="projects.loaded && !projects.projects.length" class="card empty">
        <p>{{ $t('projects.empty') }}</p>
        <RouterLink :to="{ name: 'project-new' }" class="btn btn-primary">
          {{ $t('projects.createFirst') }}
        </RouterLink>
      </div>
      <p v-else-if="projects.projects.length && !shown.length" class="card empty">
        {{ $t('projects.noMatch', { query }) }}
      </p>

      <article v-for="p in shown" :key="p.id" class="card project">
        <div class="identity">
          <span class="avatar" :class="avatarClass(p.name)" aria-hidden="true">
            {{ p.name.charAt(0) }}
          </span>
          <div class="identity-text">
            <div class="title">
              <h2>{{ p.name }}</h2>
              <span class="mono meta"
                >{{ FORGE_LABELS[p.forge]
                }}{{ p.defaultBranch ? ` · ${p.defaultBranch}` : '' }}</span
              >
            </div>
            <div class="chips">
              <span class="chip">{{ $t('common.tickets', p.ticketCount) }}</span>
              <span v-if="p.status === 'cloning'" class="chip chip-info">{{
                $t('projects.cloning')
              }}</span>
              <span v-if="p.status === 'error'" class="chip chip-danger">{{
                $t('projects.cloneFailed')
              }}</span>
              <span v-if="p.runningCount" class="chip chip-ok">
                <span class="dot" aria-hidden="true"></span
                >{{ $t('projects.agentsRunning', p.runningCount) }}
              </span>
              <span v-if="p.questionCount" class="chip chip-info">{{
                $t('projects.questions', p.questionCount)
              }}</span>
              <span v-if="p.autoRun" class="chip chip-outline">{{ $t('projects.autoRun') }}</span>
            </div>
          </div>
        </div>

        <dl class="steps">
          <div v-for="role in workflowRoles(p.workflow)" :key="role" class="step">
            <dt>{{ roleLabel(role) }}</dt>
            <dd>{{ stepLabel(p, role) }}</dd>
          </div>
        </dl>

        <div class="actions">
          <RouterLink
            :to="{ name: 'board', params: { projectId: p.id } }"
            class="btn btn-md"
            :aria-label="$t('projects.openBoard', { name: p.name })"
          >
            <AppIcon name="board" :size="16" :stroke-width="1.9" />
            {{ $t('nav.board') }}
          </RouterLink>
          <RouterLink
            :to="{ name: 'automations', params: { projectId: p.id } }"
            class="btn btn-md"
            :aria-label="$t('projects.automationsOf', { name: p.name })"
          >
            <AppIcon name="bolt" :size="16" :stroke-width="1.9" />
            {{ $t('nav.automations') }}
          </RouterLink>
          <RouterLink
            :to="{ name: 'project-settings', params: { projectId: p.id } }"
            class="btn btn-md"
            :aria-label="$t('projects.settingsOf', { name: p.name })"
          >
            <AppIcon name="settings" :size="16" :stroke-width="1.9" />
            {{ $t('sidebar.projectSettings') }}
          </RouterLink>
        </div>

        <p v-if="p.status === 'error'" class="clone-error" role="alert">
          {{ $t('projects.cloneError', { error: p.error }) }}
        </p>
      </article>
    </div>
  </div>
</template>

<style scoped>
.subtitle {
  font-size: 14px;
  color: var(--subtle);
}
.meta {
  font-size: 12px;
  color: var(--subtle);
}
.body {
  max-width: 1200px;
  padding: 24px 32px 40px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.toolbar .meta {
  font-size: 13px;
}
.search {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 12px;
  flex: 0 1 320px;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--subtle);
}
.search input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text);
  font-size: 14px;
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
}
.empty p {
  margin: 0;
}

.project {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px 28px;
  padding: 18px 20px;
}
.identity {
  flex: 1 1 300px;
  min-width: 0;
  display: flex;
  align-items: flex-start;
  gap: 14px;
}
.avatar {
  flex: 0 0 40px;
  height: 40px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  font-weight: 700;
  text-transform: uppercase;
}
.avatar-accent {
  background: var(--accent-soft);
  color: var(--accent-strong);
}
.avatar-ok {
  background: var(--ok-soft);
  color: var(--ok-text);
}
.avatar-warn {
  background: var(--warn-soft);
  color: var(--warn-text);
}
.identity-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
}
.title h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.steps {
  flex: 1 1 380px;
  min-width: 0;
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
.actions {
  flex: 0 0 auto;
  display: flex;
  gap: 8px;
}
.clone-error {
  flex: 1 1 100%;
  margin: 0;
  padding: 10px 12px;
  border-radius: var(--radius);
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 13px;
  overflow-wrap: anywhere;
}
@media (max-width: 720px) {
  .body {
    padding: 16px 16px 32px;
  }
  .project {
    padding: 16px;
  }
  .steps {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
