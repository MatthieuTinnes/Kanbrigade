<script setup lang="ts">
import { AGENT_LABELS, ROLE_LABELS, type AgentRun } from '@kanbrigade/shared'
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useNow } from '@/composables/useNow'
import { clock, duration, timeAgo, usd } from '@/lib/format'
import { isActive, RUN_STATUS_LABELS } from '@/lib/labels'
import { useProjectsStore } from '@/stores/projects'
import { useRunsStore } from '@/stores/runs'
import { useSettingsStore } from '@/stores/settings'

const route = useRoute()
const router = useRouter()
const now = useNow()
const runs = useRunsStore()
const projects = useProjectsStore()
const settings = useSettingsStore()

type Filter = 'all' | 'running' | 'paused' | 'failed' | 'done'
const filter = ref<Filter>('all')

const projectId = computed({
  get: () => (typeof route.query.projectId === 'string' ? route.query.projectId : ''),
  set: (id: string) => router.replace({ query: id ? { projectId: id } : {} }),
})

onMounted(() => {
  void runs.load()
  if (!settings.settings) void settings.load()
})

const scoped = computed(() =>
  projectId.value ? runs.all.filter((r) => r.projectId === projectId.value) : runs.all,
)

const groups: Record<Filter, (r: AgentRun) => boolean> = {
  all: () => true,
  running: (r) => r.status === 'running' || r.status === 'queued',
  paused: (r) => r.status === 'waiting_input',
  failed: (r) => r.status === 'failed' || r.status === 'interrupted' || r.status === 'cancelled',
  done: (r) => r.status === 'succeeded',
}
const labels: Record<Filter, string> = {
  all: 'Toutes',
  running: 'En cours',
  paused: 'En pause',
  failed: 'Interrompues',
  done: 'Terminées',
}

const visible = computed(() => scoped.value.filter(groups[filter.value]))
const queued = computed(() => runs.all.filter((r) => r.status === 'queued').length)
const running = computed(
  () => runs.all.filter((r) => r.status === 'running' && r.mode === 'async').length,
)

function resultText(run: AgentRun): string {
  if (run.status === 'waiting_input')
    return `Attend votre réponse depuis ${timeAgo(run.startedAt, now.value).replace('il y a ', '')}`
  if (run.status === 'queued') return 'En attente d’une place'
  if (run.status === 'running')
    return run.mode === 'sync' ? `Session tmux ${run.tmuxSession ?? ''} ouverte` : 'En cours'
  return run.result ?? ''
}
</script>

<template>
  <div>
    <header class="page-header">
      <nav aria-label="Fil d’Ariane" class="breadcrumb">
        <span class="scope">Tous les projets</span>
      </nav>
      <div class="row">
        <h1>Exécutions</h1>
        <label for="runs-project" class="visually-hidden">Projet</label>
        <select id="runs-project" v-model="projectId" class="btn btn-md">
          <option value="">Tous les projets</option>
          <option v-for="p in projects.projects" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
        <span class="spacer"></span>
        <span class="queue">
          File : {{ settings.settings?.parallelism ?? '…' }} agents en parallèle au plus ·
          {{ running }} en cours ·
          {{ queued ? `${queued} en attente de place` : 'aucun en attente de place' }}
        </span>
      </div>
    </header>

    <div class="body">
      <div role="group" aria-label="Filtrer par statut" class="filters">
        <button
          v-for="(label, key) in labels"
          :key="key"
          type="button"
          :aria-pressed="filter === key"
          @click="filter = key"
        >
          {{ label }} · {{ scoped.filter(groups[key]).length }}
        </button>
      </div>

      <div class="card table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Statut</th>
              <th scope="col">Ticket</th>
              <th scope="col">Étape</th>
              <th scope="col">Agent</th>
              <th scope="col">Modèle</th>
              <th scope="col">Début</th>
              <th scope="col">Durée</th>
              <th scope="col">Coût estimé</th>
              <th scope="col">Résultat</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="run in visible" :key="run.id">
              <td>
                <span
                  class="state"
                  :class="{
                    run: run.status === 'running' || run.status === 'queued',
                    pause: run.status === 'waiting_input',
                    fail: groups.failed(run),
                  }"
                >
                  <span v-if="isActive(run)" class="dot" aria-hidden="true"></span>
                  {{ run.status === 'waiting_input' ? 'Question' : RUN_STATUS_LABELS[run.status] }}
                </span>
              </td>
              <td>
                <RouterLink :to="{ name: 'run', params: { runId: run.id } }" class="ticket">
                  <span class="mono id">#{{ run.ticketId }}</span>
                  <span>{{ run.ticketTitle }}</span>
                </RouterLink>
              </td>
              <td>{{ ROLE_LABELS[run.role] }}</td>
              <td>
                {{ AGENT_LABELS[run.agent] }} <span class="muted">· {{ run.mode }}</span>
              </td>
              <td class="nowrap">
                <span v-if="run.model" class="mono model">{{ run.model }}</span>
                <span v-else class="muted">{{ run.model === '' ? 'Par défaut' : '—' }}</span>
              </td>
              <td class="nowrap">{{ clock(run.startedAt ?? run.createdAt) }}</td>
              <td class="nowrap">
                {{
                  run.status === 'waiting_input'
                    ? '—'
                    : duration(run.startedAt, run.finishedAt, now)
                }}
              </td>
              <td class="nowrap" :class="{ muted: run.costUsd === undefined }">
                {{ usd(run.costUsd) }}
              </td>
              <td class="result">{{ resultText(run) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="!visible.length" class="empty">Aucune exécution.</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.queue {
  font-size: 13px;
  color: var(--muted);
}
.body {
  padding: 20px 32px 40px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.filters button {
  height: 36px;
  padding: 0 14px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  font-size: 13px;
  font-weight: 500;
}
.filters button[aria-pressed='true'] {
  border-color: var(--rail-selected);
  background: var(--rail-selected);
  color: var(--on-rail);
  font-weight: 600;
}
.table-wrap {
  overflow-x: auto;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}
th {
  text-align: left;
  font-size: 12px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--muted);
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-muted);
  white-space: nowrap;
}
td {
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-soft);
  vertical-align: middle;
}
tr:last-child td {
  border-bottom: 0;
}
.state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 500;
  color: var(--muted);
  white-space: nowrap;
}
.state.run {
  color: var(--ok-text);
}
.state.pause {
  color: var(--accent);
}
.state.fail {
  color: var(--danger);
}
.ticket {
  display: flex;
  gap: 8px;
  color: var(--text);
  text-decoration: none;
  font-weight: 500;
}
.id {
  color: var(--subtle);
  font-size: 12px;
  padding-top: 2px;
}
.muted {
  color: var(--subtle);
}
.model {
  font-size: 13px;
}
.nowrap {
  white-space: nowrap;
}
.result {
  color: var(--muted);
  min-width: 220px;
}
@media (max-width: 720px) {
  .body {
    padding: 16px;
  }
}
</style>
