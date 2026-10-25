<script setup lang="ts">
import { AGENT_LABELS, ROLE_LABELS, type AgentRole, type ProjectSummary } from '@kanbrigade/shared'
import { computed, onMounted, ref } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import { plural } from '@/lib/format'
import { useProjectsStore } from '@/stores/projects'
import { useRunsStore } from '@/stores/runs'
import { useSettingsStore } from '@/stores/settings'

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

/** Teintes des initiales, attribuées d'après le nom pour rester stables. */
const AVATARS = ['avatar-accent', 'avatar-ok', 'avatar-warn']

function avatarClass(name: string): string {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return AVATARS[hash % AVATARS.length]!
}

/** « Claude », ou « Claude · Opus 5.5 » si le projet fixe le modèle de l'étape. */
function stepLabel(p: ProjectSummary, role: AgentRole): string {
  const agent = p.defaultAgents[role]
  const model = p.models[role]
  return model
    ? `${AGENT_LABELS[agent]} · ${settings.modelLabel(agent, model)}`
    : AGENT_LABELS[agent]
}
</script>

<template>
  <div>
    <header class="page-header">
      <nav aria-label="Fil d’Ariane" class="breadcrumb">
        <span class="scope">Tous les projets</span>
      </nav>
      <div class="row">
        <h1>Projets</h1>
        <span class="subtitle">Un tableau par dépôt git</span>
        <span class="spacer"></span>
        <RouterLink :to="{ name: 'project-new' }" class="btn btn-primary">
          <AppIcon name="plus" :size="16" :stroke-width="2.25" />
          Nouveau projet
        </RouterLink>
      </div>
    </header>

    <div class="body">
      <div v-if="projects.projects.length" class="toolbar">
        <div class="search">
          <AppIcon name="search" :size="16" :stroke-width="2" />
          <label for="search-project" class="visually-hidden">Filtrer les projets</label>
          <input
            id="search-project"
            v-model="query"
            type="search"
            placeholder="Filtrer par nom ou dépôt"
          />
        </div>
        <span class="meta">
          {{ plural(projects.projects.length, 'projet') }}
          <template v-if="runs.activeCount">
            · {{ plural(runs.activeCount, 'agent en cours', 'agents en cours') }}
          </template>
        </span>
      </div>

      <div v-if="projects.loaded && !projects.projects.length" class="card empty">
        <p>Aucun projet. Ajoutez un dépôt pour créer son tableau.</p>
        <RouterLink :to="{ name: 'project-new' }" class="btn btn-primary">
          Créer un premier projet
        </RouterLink>
      </div>
      <p v-else-if="projects.projects.length && !shown.length" class="card empty">
        Aucun projet ne correspond à « {{ query }} ».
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
              <span class="chip">{{ plural(p.ticketCount, 'ticket') }}</span>
              <span v-if="p.status === 'cloning'" class="chip chip-info">Clonage…</span>
              <span v-if="p.status === 'error'" class="chip chip-danger">Clone échoué</span>
              <span v-if="p.runningCount" class="chip chip-ok">
                <span class="dot" aria-hidden="true"></span
                >{{ plural(p.runningCount, 'agent en cours', 'agents en cours') }}
              </span>
              <span v-if="p.questionCount" class="chip chip-info">{{
                plural(p.questionCount, 'question')
              }}</span>
              <span v-if="p.autoRun" class="chip chip-outline">Lancement auto</span>
            </div>
          </div>
        </div>

        <dl class="steps">
          <div v-for="(label, role) in ROLE_LABELS" :key="role" class="step">
            <dt>{{ label }}</dt>
            <dd>{{ stepLabel(p, role) }}</dd>
          </div>
        </dl>

        <div class="actions">
          <RouterLink
            :to="{ name: 'board', params: { projectId: p.id } }"
            class="btn btn-md"
            :aria-label="`Ouvrir le tableau de ${p.name}`"
          >
            <AppIcon name="board" :size="16" :stroke-width="1.9" />
            Tableau
          </RouterLink>
          <RouterLink
            :to="{ name: 'project-settings', params: { projectId: p.id } }"
            class="btn btn-md"
            :aria-label="`Paramètres de ${p.name}`"
          >
            <AppIcon name="settings" :size="16" :stroke-width="1.9" />
            Paramètres
          </RouterLink>
        </div>

        <p v-if="p.status === 'error'" class="clone-error" role="alert">
          Le clone a échoué : {{ p.error }}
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
