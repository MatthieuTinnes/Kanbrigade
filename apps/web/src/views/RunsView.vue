<script setup lang="ts">
import { AGENT_LABELS, type AgentRun } from '@kanbrigade/shared'
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import { useNow } from '@/composables/useNow'
import { useI18n } from 'vue-i18n'
import { clock, duration, tokenDetails, tokens, usd } from '@/lib/format'
import { effortText, isActive, roleLabel, runStatusLabel, subjectRef } from '@/lib/labels'
import { useProjectsStore } from '@/stores/projects'
import { useRunsStore } from '@/stores/runs'
import { useSettingsStore } from '@/stores/settings'

const route = useRoute()
const router = useRouter()
const now = useNow()
const runs = useRunsStore()
const projects = useProjectsStore()
const settings = useSettingsStore()
const { t } = useI18n()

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
const filters = Object.keys(groups) as Filter[]

const visible = computed(() => scoped.value.filter(groups[filter.value]))
const queued = computed(() => runs.all.filter((r) => r.status === 'queued').length)
const running = computed(
  () => runs.all.filter((r) => r.status === 'running' && r.mode === 'async').length,
)

function resultText(run: AgentRun): string {
  if (run.status === 'waiting_input') {
    return t('runs.waitingSince', { duration: duration(run.startedAt, undefined, now.value) })
  }
  if (run.status === 'queued') return t('runs.waitingSlot')
  if (run.status === 'running') {
    return run.mode === 'sync'
      ? t('runs.tmuxOpen', { session: run.tmuxSession ?? '' })
      : t('runStatus.running')
  }
  return run.result ?? ''
}
</script>

<template>
  <div>
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope">{{ $t('sidebar.allProjects') }}</span>
      </nav>
      <div class="row">
        <h1>{{ $t('nav.runs') }}</h1>
        <label for="runs-project" class="visually-hidden">{{ $t('sidebar.project') }}</label>
        <select id="runs-project" v-model="projectId" class="btn btn-md">
          <option value="">{{ $t('sidebar.allProjects') }}</option>
          <option v-for="p in projects.projects" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
        <RouterLink
          :to="{ name: 'usage', query: projectId ? { projectId } : {} }"
          class="btn btn-ghost btn-sm"
        >
          <AppIcon name="chart" :size="16" />{{ $t('usage.open') }}
        </RouterLink>
        <span class="spacer"></span>
        <span class="queue">
          {{ $t('runs.queue', { n: settings.settings?.parallelism ?? '…' }) }} ·
          {{ $t('sidebar.running', { n: running }) }} ·
          {{ $t('runs.queued', queued) }}
        </span>
      </div>
    </header>

    <div class="body">
      <div role="group" :aria-label="$t('runs.filterByStatus')" class="filters">
        <button
          v-for="key in filters"
          :key="key"
          type="button"
          :aria-pressed="filter === key"
          @click="filter = key"
        >
          {{ $t(`runs.filters.${key}`) }} · {{ scoped.filter(groups[key]).length }}
        </button>
      </div>

      <div class="card table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">{{ $t('runs.columns.status') }}</th>
              <th scope="col">{{ $t('runs.columns.ticket') }}</th>
              <th scope="col">{{ $t('startRun.step') }}</th>
              <th scope="col">{{ $t('models.agent') }}</th>
              <th scope="col">{{ $t('models.model') }}</th>
              <th scope="col">{{ $t('runs.columns.start') }}</th>
              <th scope="col">{{ $t('runs.columns.duration') }}</th>
              <th scope="col">{{ $t('runs.columns.cost') }}</th>
              <th scope="col">{{ $t('runs.columns.tokens') }}</th>
              <th scope="col">{{ $t('runs.columns.result') }}</th>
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
                  {{ runStatusLabel(run.status) }}
                </span>
              </td>
              <td>
                <RouterLink :to="{ name: 'run', params: { runId: run.id } }" class="ticket">
                  <span class="mono id">{{ subjectRef(run.subject) }}</span>
                  <span>{{ run.ticketTitle }}</span>
                </RouterLink>
              </td>
              <td>{{ roleLabel(run.role) }}</td>
              <td>
                {{ AGENT_LABELS[run.agent] }}
                <span class="muted">· {{ $t(`runs.mode.${run.mode}`) }}</span>
              </td>
              <td class="nowrap">
                <span v-if="run.model" class="mono model">{{ run.model }}</span>
                <span v-else class="muted">{{
                  run.model === '' ? $t('runs.defaultModel') : '—'
                }}</span>
                <span v-if="run.effort" class="muted"> · {{ effortText(run.effort) }}</span>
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
              <td
                class="nowrap"
                :class="{ muted: !run.tokens }"
                :title="tokenDetails(run.tokens) || undefined"
              >
                {{ tokens(run.tokens) }}
              </td>
              <td class="result">{{ resultText(run) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="!visible.length" class="empty">{{ $t('runs.empty') }}</p>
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
