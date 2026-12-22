<script setup lang="ts">
import {
  FORGE_CLIS,
  HARNESSES,
  StorageCategoryId,
  type DevToolId,
  type ForgeKind,
  type HarnessId,
  type ProjectUsage,
  type SystemReport,
  type SystemTool,
  type WorktreeUsage,
} from '@kanbrigade/shared'
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '@/api/client'
import AppIcon from '@/components/AppIcon.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { useAuthStore } from '@/stores/auth'
import { useNow } from '@/composables/useNow'
import { clock, dateTime, duration, fileSize, timeAgo } from '@/lib/format'
import { devToolName, HARNESS_STATUS_CHIPS, harnessStatusLabel } from '@/lib/labels'
import { compareVersions } from '@/lib/tools'

/** Live parts of the page (activity, volumes) refresh this often while it is open. */
const REFRESH_MS = 15_000
/** A volume this full is flagged; the second threshold turns the alert red. */
const VOLUME_WARN = 0.8
const VOLUME_FULL = 0.9

const { t } = useI18n()
const auth = useAuthStore()
const now = useNow()
const report = ref<SystemReport>()
const error = ref<string>()
/** Failure of the last scan: kept until a scan succeeds, `load()` does not clear it. */
const scanError = ref<string>()
const scanning = ref(false)
const copied = ref(false)
const notice = ref<string>()

async function load() {
  try {
    report.value = await api.system()
    error.value = undefined
  } catch (e) {
    error.value = t('system.loadError', { error: (e as Error).message })
  }
}

async function rescan() {
  scanning.value = true
  try {
    await api.scanSystem()
    scanError.value = undefined
  } catch (e) {
    scanError.value = t('system.scanError', { error: (e as Error).message })
  } finally {
    scanning.value = false
  }
  await load()
}

let timer: ReturnType<typeof setInterval> | undefined
onMounted(async () => {
  await load()
  if (report.value && !report.value.storage && !report.value.scanning) void rescan()
  timer = setInterval(() => void load(), REFRESH_MS)
})
onUnmounted(() => clearInterval(timer))

const storage = computed(() => report.value?.storage ?? undefined)
const isScanning = computed(() => scanning.value || !!report.value?.scanning)
const size = (bytes: number) => fileSize(bytes)

async function copyDiagnostic() {
  if (!report.value) return
  await navigator.clipboard.writeText(JSON.stringify(report.value, null, 2))
  copied.value = true
  setTimeout(() => (copied.value = false), 2000)
}

// ── Alerts and overview ──

function ratio(v: { usedBytes: number; totalBytes: number }) {
  return v.totalBytes ? v.usedBytes / v.totalBytes : 0
}

const alerts = computed(() => {
  const r = report.value
  if (!r) return []
  const list: { text: string; danger: boolean }[] = []
  for (const v of r.volumes) {
    const used = ratio(v)
    if (used < VOLUME_WARN) continue
    list.push({
      text: t('system.alerts.volume', {
        path: v.path,
        pct: Math.round(used * 100),
        free: size(v.freeBytes),
      }),
      danger: used >= VOLUME_FULL,
    })
  }
  const { forgePolling, automations, cleanup } = r.activity
  if (forgePolling.error) {
    list.push({ text: t('system.alerts.forge', { error: forgePolling.error }), danger: false })
  }
  if (automations.error) {
    list.push({ text: t('system.alerts.automations', { error: automations.error }), danger: false })
  }
  if (cleanup.error) {
    list.push({ text: t('system.alerts.cleanup', { error: cleanup.error }), danger: false })
  }
  return list
})

const volumes = computed(() =>
  (report.value?.volumes ?? []).map((v) => {
    const used = ratio(v)
    return {
      ...v,
      pct: Math.round(used * 100),
      label: t(`system.volume.${v.role}`),
      chip:
        used >= VOLUME_FULL
          ? { text: t('system.volume.full'), class: 'chip-danger' }
          : used >= VOLUME_WARN
            ? { text: t('system.volume.nearlyFull'), class: 'chip-warn' }
            : undefined,
      level: used >= VOLUME_FULL ? 'full' : used >= VOLUME_WARN ? 'warn' : 'ok',
    }
  }),
)

// ── Storage ──

/** "32 %", "< 1 %" for a category too small to round to a percent. */
function shareText(bytes: number, total: number): string {
  const pct = total ? (bytes / total) * 100 : 0
  return pct > 0 && pct < 1 ? '< 1 %' : `${Math.round(pct)} %`
}

/** Color of a category: fixed by its place in the list, never by its rank. */
const seriesColor = (id: StorageCategoryId) =>
  `var(--series-${StorageCategoryId.options.indexOf(id) + 1})`

const categories = computed(() => {
  const scan = storage.value
  if (!scan) return []
  const last = scan.categories.filter((c) => c.bytes > 0)
  return last.map((c, i) => ({
    ...c,
    label: t(`system.category.${c.id}`),
    color: seriesColor(c.id),
    share: shareText(c.bytes, scan.totalBytes),
    first: i === 0,
    last: i === last.length - 1,
    content: c.entries
      .slice(0, 4)
      .map((e) => `${e.name.split('/').pop()} ${size(e.bytes)}`)
      .join(' · '),
  }))
})

const chartLabel = computed(() =>
  t('system.storageChart', {
    list: categories.value.map((c) => `${c.label} ${size(c.bytes)}`).join(', '),
  }),
)

const reclaimable = computed(
  () => storage.value?.projects.reduce((sum, p) => sum + p.reclaimableBytes, 0) ?? 0,
)

const maxProject = computed(() =>
  Math.max(1, ...(storage.value?.projects.map((p) => p.totalBytes) ?? [])),
)

const largestWorktrees = computed(() =>
  (storage.value?.projects ?? [])
    .flatMap((p) =>
      p.worktrees.map((w) => ({ ...w, projectId: p.projectId, project: p.name, userId: p.userId })),
    )
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 10),
)

// ── Users (multi-user only) ──

/** The board of another user's project is out of reach, even for an admin: no link to it. */
const ownProject = (userId: string) => !auth.multiUser || userId === auth.user?.id

const userNames = computed(
  () =>
    new Map(
      [...(report.value?.activity.users ?? []), ...(storage.value?.users ?? [])].map((u) => [
        u.userId,
        u.name,
      ]),
    ),
)
const userName = (userId: string) => userNames.value.get(userId) ?? userId

const maxUser = computed(() =>
  Math.max(1, ...(storage.value?.users.map((u) => u.totalBytes) ?? [])),
)

/** Storage (once measured) and live activity of each user, the largest first. */
const users = computed(() => {
  const activity = new Map((report.value?.activity.users ?? []).map((a) => [a.userId, a]))
  const measured = storage.value?.users ?? []
  const ids = [
    ...measured.map((u) => u.userId),
    ...[...activity.keys()].filter((id) => !measured.some((u) => u.userId === id)),
  ]
  return ids.map((userId) => ({
    userId,
    name: userName(userId),
    storage: measured.find((u) => u.userId === userId),
    activity: activity.get(userId),
  }))
})

function worktreeChip(w: WorktreeUsage): { text: string; class: string } {
  if (w.state === 'done') {
    if (w.dirty) return { text: t('system.dirty'), class: 'chip-warn' }
    if (w.removableAt && Date.parse(w.removableAt) > now.value) {
      return { text: t('system.removedAt', { time: clock(w.removableAt) }), class: '' }
    }
  }
  const classes: Partial<Record<WorktreeUsage['state'], string>> = {
    running: 'chip-info',
    preview: 'chip-info',
    orphan: 'chip-warn',
  }
  return { text: t(`system.worktreeState.${w.state}`), class: classes[w.state] ?? '' }
}

// ── Cleanup ──

const confirmClean = useTemplateRef<InstanceType<typeof ConfirmDialog>>('confirmClean')
const toClean = ref<ProjectUsage>()

const dirtyToClean = computed(() =>
  (toClean.value?.worktrees ?? [])
    .filter((w) => w.state === 'done' && w.dirty)
    .map((w) => (w.ticketId ? `#${w.ticketId}` : w.name))
    .join(', '),
)

function askClean(project: ProjectUsage) {
  toClean.value = project
  confirmClean.value?.open()
}

async function clean() {
  const project = toClean.value
  if (!project) return
  const { removed } = await api.cleanProject(project.projectId)
  notice.value = t('system.cleaned', removed)
  await rescan()
}

// ── Tools ──

function toolName(tool: SystemTool): string {
  if (tool.kind === 'harness') return HARNESSES[tool.id as HarnessId].name
  if (tool.kind === 'forgeCli') return FORGE_CLIS[tool.id as ForgeKind].command
  return devToolName(tool.id as DevToolId)
}

function toolChip(tool: SystemTool): { text: string; class: string } {
  if (tool.status !== 'ready') {
    return { text: harnessStatusLabel(tool.status), class: HARNESS_STATUS_CHIPS[tool.status] }
  }
  if (tool.system) {
    // Older than the version Kanbrigade installs and is tested with.
    const older = tool.version && (compareVersions(tool.version, tool.targetVersion) ?? 0) < 0
    return older
      ? { text: t('system.olderOnServer'), class: 'chip-warn' }
      : { text: t('system.onServer'), class: '' }
  }
  if (tool.version !== tool.targetVersion) {
    return { text: t('system.updateAvailable'), class: 'chip-warn' }
  }
  return { text: t('system.upToDate'), class: 'chip-ok' }
}

function toolSize(tool: SystemTool): string {
  return tool.sizeBytes ? size(tool.sizeBytes) : '—'
}

// ── Activity ──

function pass(job: { lastAt?: string; nextAt?: string }): string {
  const last = job.lastAt
    ? t('system.lastPass', { ago: timeAgo(job.lastAt, now.value) })
    : t('system.notYet')
  return job.nextAt ? `${last} · ${t('system.nextPass', { time: clock(job.nextAt) })}` : last
}

const activity = computed(() => {
  const a = report.value?.activity
  if (!a) return []
  const ok = { text: t('system.ok'), class: 'chip-ok' }
  const idle = { text: t('system.idle'), class: '' }
  const active = { text: t('system.active'), class: 'chip-info' }
  const failed = { text: t('system.error'), class: 'chip-danger' }
  const busy = a.runs.running + a.runs.queued + a.runs.waitingInput > 0
  return [
    {
      label: t('system.runs'),
      value: t('system.runsValue', { running: a.runs.running, queued: a.runs.queued }),
      detail: t('system.runsDetail', { n: a.runs.parallelism, waiting: a.runs.waitingInput }),
      chip: busy ? active : idle,
    },
    {
      label: t('system.chat'),
      value: t('system.chatValue', a.chatSessions),
      detail: t('system.chatDetail'),
      chip: a.chatSessions ? active : idle,
    },
    {
      label: t('system.previews'),
      value: t('system.previewsValue', a.previews),
      detail: '',
      chip: a.previews ? active : idle,
    },
    {
      label: t('system.browser'),
      value: a.browser.running ? t('system.browserOn', a.browser.tabs) : t('system.browserOff'),
      detail: t('system.browserDetail'),
      chip: a.browser.running ? active : idle,
    },
    {
      label: t('system.forge'),
      value: pass(a.forgePolling),
      detail: a.forgePolling.error ?? t('system.forgeDetail', a.forgePolling.tracked),
      chip: a.forgePolling.error ? failed : ok,
    },
    {
      label: t('system.automations'),
      value: pass(a.automations),
      detail: a.automations.error ?? t('system.automationsDetail'),
      chip: a.automations.error ? failed : ok,
    },
    {
      label: t('system.cleanup'),
      value: pass(a.cleanup),
      detail: a.cleanup.error ?? t('system.cleanupDetail', a.cleanup.removed),
      chip: a.cleanup.error ? failed : ok,
    },
  ]
})

// ── Technical details ──

const facts = computed(() => {
  const s = report.value?.server
  if (!s) return []
  return [
    {
      label: t('system.facts.version'),
      value: s.commit ? `${s.version} (${s.commit})` : s.version,
      mono: true,
    },
    { label: t('system.facts.node'), value: s.node, mono: true },
    {
      label: t('system.facts.platform'),
      value: `${s.platform} ${s.arch}${s.docker ? ' · Docker' : ''}`,
      mono: false,
    },
    { label: t('system.facts.startedAt'), value: dateTime(s.startedAt), mono: false },
    {
      label: t('system.facts.memory'),
      value: t('system.facts.memoryValue', { rss: size(s.rssBytes), heap: size(s.heapUsedBytes) }),
      mono: false,
    },
    {
      label: t('system.facts.host'),
      value: t('system.facts.hostValue', {
        cpus: s.cpus,
        free: size(s.memFreeBytes),
        total: size(s.memTotalBytes),
      }),
      mono: false,
    },
    {
      label: t('system.facts.load'),
      value: s.loadAvg.map((n) => n.toFixed(2)).join(' · '),
      mono: true,
    },
    { label: t('system.facts.dataDir'), value: s.dataDir, mono: true },
    { label: t('system.facts.toolsDir'), value: s.toolsDir, mono: true },
    {
      label: t('system.facts.database'),
      value: s.migration
        ? t('system.facts.databaseValue', { size: size(s.dbBytes), migration: s.migration })
        : size(s.dbBytes),
      mono: false,
    },
    { label: t('system.facts.internalUrl'), value: s.internalUrl, mono: true },
  ]
})
</script>

<template>
  <div>
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope">{{ $t('sidebar.app') }}</span>
      </nav>
      <div class="row">
        <h1>{{ $t('system.title') }}</h1>
        <span class="spacer"></span>
        <span class="scan-status" role="status">
          <template v-if="isScanning">{{ $t('system.scanning') }}</template>
          <template v-else-if="storage">
            {{
              $t('system.scannedAgo', {
                ago: timeAgo(storage.scannedAt, now),
                duration: `${(storage.durationMs / 1000).toFixed(1)} s`,
              })
            }}
          </template>
          <template v-else>{{ $t('system.neverScanned') }}</template>
        </span>
        <button
          type="button"
          class="btn"
          :disabled="isScanning"
          :aria-busy="isScanning"
          @click="rescan"
        >
          <AppIcon name="refresh" :size="16" />{{ $t('system.rescan') }}
        </button>
        <button type="button" class="btn" :disabled="!report" @click="copyDiagnostic">
          <AppIcon :name="copied ? 'check' : 'copy'" :size="16" />
          {{ copied ? $t('system.copied') : $t('system.copyDiagnostic') }}
        </button>
      </div>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      <p v-if="scanError" class="error-text" role="alert">{{ scanError }}</p>
      <p v-if="notice" class="ok-text" role="status">{{ notice }}</p>
    </header>

    <div v-if="report" class="page-body">
      <nav :aria-label="$t('system.sections')" class="sections">
        <a href="#overview">{{ $t('system.overview') }}</a>
        <a href="#storage">{{ $t('system.storage') }}</a>
        <a href="#projects">{{ $t('system.projects') }}</a>
        <a v-if="auth.multiUser" href="#users">{{ $t('system.users') }}</a>
        <a href="#tools">{{ $t('system.tools') }}</a>
        <a href="#activity">{{ $t('system.activity') }}</a>
        <a href="#server">{{ $t('system.server') }}</a>
      </nav>

      <div class="panels wide">
        <div v-if="alerts.length" class="alerts">
          <p
            v-for="alert in alerts"
            :key="alert.text"
            class="alert"
            :class="{ danger: alert.danger }"
            role="alert"
          >
            <svg
              aria-hidden="true"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M12 3l10 18H2z" />
              <path d="M12 10v5M12 18h.01" />
            </svg>
            <span>{{ alert.text }}</span>
          </p>
        </div>

        <section id="overview" class="tiles" :aria-label="$t('system.overview')">
          <div v-for="v in volumes" :key="v.path" class="card tile">
            <span class="tile-label">
              <span>{{ v.label }}</span>
              <span v-if="v.chip" class="chip" :class="v.chip.class">{{ v.chip.text }}</span>
            </span>
            <span class="mono tile-path" :title="v.path">{{ v.path }}</span>
            <span class="tile-value">{{ v.pct }} %</span>
            <span
              class="meter"
              role="meter"
              :aria-label="v.label"
              :aria-valuenow="v.pct"
              aria-valuemin="0"
              aria-valuemax="100"
            >
              <span :class="v.level" :style="{ width: `${v.pct}%` }"></span>
            </span>
            <span class="tile-hint">
              {{
                $t('system.volume.usage', {
                  used: size(v.usedBytes),
                  total: size(v.totalBytes),
                  free: size(v.freeBytes),
                })
              }}
            </span>
          </div>
          <div class="card tile">
            <span class="tile-label">{{ $t('system.agents') }}</span>
            <span class="tile-value">
              {{ report.activity.runs.running }}
              <small>{{ $t('system.inParallel', { n: report.activity.runs.parallelism }) }}</small>
            </span>
            <span class="tile-hint">
              {{
                $t('system.agentsDetail', {
                  queued: report.activity.runs.queued,
                  waiting: report.activity.runs.waitingInput,
                })
              }}
            </span>
          </div>
          <div class="card tile">
            <span class="tile-label">{{ $t('system.serverTile') }}</span>
            <span class="tile-value">{{ report.server.version }}</span>
            <span class="tile-hint">
              {{
                $t('system.uptime', {
                  duration: duration(report.server.startedAt, undefined, now),
                  rss: size(report.server.rssBytes),
                })
              }}
            </span>
          </div>
        </section>

        <section id="storage" class="card panel">
          <div class="panel-title">
            <h2>{{ $t('system.storage') }}</h2>
            <span v-if="storage" class="hint">
              {{
                $t('system.storageTotal', {
                  total: size(storage.totalBytes),
                  reclaimable: size(reclaimable),
                })
              }}
            </span>
          </div>
          <template v-if="storage">
            <div class="stack" role="img" :aria-label="chartLabel">
              <span
                v-for="c in categories"
                :key="c.id"
                class="segment"
                :class="{ first: c.first, last: c.last }"
                :style="{ flexGrow: c.bytes, background: c.color }"
                :title="`${c.label} — ${size(c.bytes)} (${c.share})`"
              ></span>
            </div>
            <div class="table-box">
              <table class="table">
                <thead>
                  <tr>
                    <th>{{ $t('system.col.category') }}</th>
                    <th class="num">{{ $t('system.col.size') }}</th>
                    <th class="num">{{ $t('system.col.share') }}</th>
                    <th>{{ $t('system.col.content') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="c in categories" :key="c.id">
                    <td>
                      <span class="legend">
                        <span class="swatch" :style="{ background: c.color }"></span>{{ c.label }}
                      </span>
                    </td>
                    <td class="num">{{ size(c.bytes) }}</td>
                    <td class="num muted">{{ c.share }}</td>
                    <td class="muted wrap">{{ c.content }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </template>
          <p v-else class="empty">
            {{ isScanning ? $t('system.scanning') : $t('system.notScanned') }}
          </p>
        </section>

        <section id="projects" class="card panel">
          <div class="panel-title">
            <h2>{{ $t('system.projects') }}</h2>
          </div>
          <p class="hint">{{ $t('system.reclaimableHint') }}</p>
          <template v-if="storage">
            <p v-if="!storage.projects.length" class="empty">{{ $t('system.noProjects') }}</p>
            <div v-else class="table-box">
              <table class="table">
                <thead>
                  <tr>
                    <th>{{ $t('system.col.project') }}</th>
                    <th v-if="auth.multiUser">{{ $t('system.col.user') }}</th>
                    <th class="num">{{ $t('system.col.clone') }}</th>
                    <th class="num">{{ $t('system.col.worktrees') }}</th>
                    <th class="num">{{ $t('system.col.previews') }}</th>
                    <th class="num">{{ $t('system.col.apks') }}</th>
                    <th>{{ $t('system.col.total') }}</th>
                    <th class="num">{{ $t('system.col.reclaimable') }}</th>
                    <th>
                      <span class="visually-hidden">{{ $t('common.actions') }}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="p in storage.projects" :key="p.projectId">
                    <td>
                      <RouterLink
                        v-if="ownProject(p.userId)"
                        :to="{ name: 'board', params: { projectId: p.projectId } }"
                        class="strong-link"
                        >{{ p.name }}</RouterLink
                      >
                      <span v-else class="strong">{{ p.name }}</span>
                    </td>
                    <td v-if="auth.multiUser" class="muted">{{ userName(p.userId) }}</td>
                    <td class="num">{{ size(p.repoBytes) }}</td>
                    <td class="num">
                      {{ size(p.worktreeBytes) }}
                      <span class="muted">· {{ p.worktrees.length }}</span>
                    </td>
                    <td class="num">{{ p.previewBytes ? size(p.previewBytes) : '—' }}</td>
                    <td class="num">{{ p.apkBytes ? size(p.apkBytes) : '—' }}</td>
                    <td>
                      <span class="total">
                        <span class="bar" aria-hidden="true">
                          <span :style="{ width: `${(p.totalBytes / maxProject) * 100}%` }"></span>
                        </span>
                        <span class="num">{{ size(p.totalBytes) }}</span>
                      </span>
                    </td>
                    <td class="num">{{ p.reclaimableBytes ? size(p.reclaimableBytes) : '—' }}</td>
                    <td class="actions">
                      <button
                        v-if="p.reclaimableBytes"
                        type="button"
                        class="btn btn-sm"
                        :aria-label="$t('system.cleanLabel', { project: p.name })"
                        @click="askClean(p)"
                      >
                        {{ $t('system.clean') }}
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <details v-if="largestWorktrees.length" class="largest">
              <summary>{{ $t('system.largest') }}</summary>
              <div class="table-box">
                <table class="table">
                  <thead>
                    <tr>
                      <th>{{ $t('system.col.worktree') }}</th>
                      <th>{{ $t('system.col.project') }}</th>
                      <th v-if="auth.multiUser">{{ $t('system.col.user') }}</th>
                      <th>{{ $t('system.col.ticket') }}</th>
                      <th class="num">{{ $t('system.col.size') }}</th>
                      <th>{{ $t('system.col.state') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="w in largestWorktrees" :key="`${w.projectId}/${w.name}`">
                      <td class="mono">{{ w.name }}</td>
                      <td class="muted">{{ w.project }}</td>
                      <td v-if="auth.multiUser" class="muted">{{ userName(w.userId) }}</td>
                      <td class="wrap">
                        <RouterLink
                          v-if="w.ticketId && w.title && ownProject(w.userId)"
                          :to="{
                            name: 'ticket',
                            params: { projectId: w.projectId, ticketId: w.ticketId },
                          }"
                          >#{{ w.ticketId }} {{ w.title }}</RouterLink
                        >
                        <span v-else-if="w.ticketId && w.title"
                          >#{{ w.ticketId }} {{ w.title }}</span
                        >
                        <span v-else class="muted">—</span>
                      </td>
                      <td class="num">{{ size(w.bytes) }}</td>
                      <td>
                        <span class="chip" :class="worktreeChip(w).class">
                          {{ worktreeChip(w).text }}
                        </span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </details>
          </template>
          <p v-else class="empty">
            {{ isScanning ? $t('system.scanning') : $t('system.notScanned') }}
          </p>
        </section>

        <section v-if="auth.multiUser" id="users" class="card panel">
          <div class="panel-title">
            <h2>{{ $t('system.users') }}</h2>
          </div>
          <p class="hint">{{ $t('system.usersHint') }}</p>
          <p v-if="!storage" class="empty">
            {{ isScanning ? $t('system.scanning') : $t('system.notScanned') }}
          </p>
          <p v-if="!users.length" class="empty">{{ $t('system.noUsers') }}</p>
          <div v-else class="table-box">
            <table class="table">
              <thead>
                <tr>
                  <th>{{ $t('system.col.user') }}</th>
                  <th class="num">{{ $t('system.col.projects') }}</th>
                  <th class="num">{{ $t('system.col.clone') }}</th>
                  <th class="num">{{ $t('system.col.worktrees') }}</th>
                  <th class="num">{{ $t('system.col.previews') }}</th>
                  <th class="num">{{ $t('system.col.apks') }}</th>
                  <th>{{ $t('system.col.total') }}</th>
                  <th class="num">{{ $t('system.col.reclaimable') }}</th>
                  <th class="num" :title="$t('system.col.runsTitle')">
                    {{ $t('system.col.runs') }}
                  </th>
                  <th class="num" :title="$t('system.col.totalRunsTitle')">
                    {{ $t('system.col.totalRuns') }}
                  </th>
                  <th class="num">{{ $t('system.col.activePreviews') }}</th>
                  <th class="num">{{ $t('system.col.chats') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="u in users" :key="u.userId">
                  <td>
                    <RouterLink :to="{ name: 'users' }" class="strong-link">{{
                      u.name
                    }}</RouterLink>
                  </td>
                  <template v-if="u.storage">
                    <td class="num">{{ u.storage.projectCount }}</td>
                    <td class="num">{{ size(u.storage.repoBytes) }}</td>
                    <td class="num">{{ size(u.storage.worktreeBytes) }}</td>
                    <td class="num">
                      {{ u.storage.previewBytes ? size(u.storage.previewBytes) : '—' }}
                    </td>
                    <td class="num">{{ u.storage.apkBytes ? size(u.storage.apkBytes) : '—' }}</td>
                    <td>
                      <span class="total">
                        <span class="bar" aria-hidden="true">
                          <span
                            :style="{ width: `${(u.storage.totalBytes / maxUser) * 100}%` }"
                          ></span>
                        </span>
                        <span class="num">{{ size(u.storage.totalBytes) }}</span>
                      </span>
                    </td>
                    <td class="num">
                      {{ u.storage.reclaimableBytes ? size(u.storage.reclaimableBytes) : '—' }}
                    </td>
                  </template>
                  <template v-else>
                    <td v-for="n in 7" :key="n" class="num muted">—</td>
                  </template>
                  <td
                    class="num"
                    :title="
                      $t('system.runsCellTitle', {
                        running: u.activity?.running ?? 0,
                        queued: u.activity?.queued ?? 0,
                        waiting: u.activity?.waitingInput ?? 0,
                      })
                    "
                  >
                    {{ u.activity?.running ?? 0 }} · {{ u.activity?.queued ?? 0 }} ·
                    {{ u.activity?.waitingInput ?? 0 }}
                  </td>
                  <td class="num">{{ u.activity?.totalRuns ?? 0 }}</td>
                  <td class="num">{{ u.activity?.previews ?? 0 }}</td>
                  <td class="num">{{ u.activity?.chatSessions ?? 0 }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section id="tools" class="card panel">
          <div class="panel-title">
            <h2>{{ $t('system.tools') }}</h2>
            <i18n-t keypath="system.toolsHint" tag="span" class="hint">
              <template #settings>
                <RouterLink :to="{ name: 'settings' }">{{ $t('system.settingsLink') }}</RouterLink>
              </template>
            </i18n-t>
          </div>
          <div class="table-box">
            <table class="table">
              <thead>
                <tr>
                  <th>{{ $t('system.col.tool') }}</th>
                  <th>{{ $t('system.col.type') }}</th>
                  <th>{{ $t('system.col.installed') }}</th>
                  <th>{{ $t('system.col.pinned') }}</th>
                  <th class="num">{{ $t('system.col.size') }}</th>
                  <th>{{ $t('system.col.state') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="tool in report.tools" :key="tool.key">
                  <td class="strong">{{ toolName(tool) }}</td>
                  <td class="muted">{{ $t(`system.kind.${tool.kind}`) }}</td>
                  <td class="mono">{{ tool.version ?? '—' }}</td>
                  <td class="mono muted">{{ tool.targetVersion }}</td>
                  <td class="num">{{ toolSize(tool) }}</td>
                  <td>
                    <span class="chip" :class="toolChip(tool).class">{{
                      toolChip(tool).text
                    }}</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section id="activity" class="card panel">
          <h2>{{ $t('system.activity') }}</h2>
          <div class="activity">
            <div v-for="item in activity" :key="item.label" class="activity-item">
              <span class="activity-head">
                <span class="muted">{{ item.label }}</span>
                <span class="chip" :class="item.chip.class">{{ item.chip.text }}</span>
              </span>
              <span class="strong">{{ item.value }}</span>
              <span v-if="item.detail" class="hint">{{ item.detail }}</span>
            </div>
          </div>
        </section>

        <section id="server" class="card panel">
          <h2>{{ $t('system.server') }}</h2>
          <dl class="facts">
            <template v-for="fact in facts" :key="fact.label">
              <dt>{{ fact.label }}</dt>
              <dd :class="{ mono: fact.mono }">{{ fact.value }}</dd>
            </template>
          </dl>
        </section>
      </div>
    </div>

    <ConfirmDialog
      ref="confirmClean"
      :title="$t('system.cleanTitle', { project: toClean?.name ?? '' })"
      :confirm-label="$t('system.cleanConfirm')"
      :action="clean"
    >
      <p>{{ $t('system.cleanBody', { size: size(toClean?.reclaimableBytes ?? 0) }) }}</p>
      <p v-if="dirtyToClean">{{ $t('system.cleanDirty', { list: dirtyToClean }) }}</p>
      <p>{{ $t('system.cleanBranches') }}</p>
    </ConfirmDialog>
  </div>
</template>

<style scoped>
.scan-status {
  font-size: 13px;
  color: var(--muted);
}
.panels.wide {
  max-width: 1100px;
}
.panel-title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 16px;
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--muted);
}
.muted {
  color: var(--muted);
}
.strong {
  font-weight: 500;
}
.empty {
  margin: 0;
}

.alerts {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.alert {
  margin: 0;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 16px;
  border: 1px solid var(--warn);
  border-radius: var(--radius);
  background: var(--warn-soft);
  color: var(--warn-text);
}
.alert.danger {
  border-color: var(--danger);
  background: var(--danger-soft);
  color: var(--danger);
}
.alert svg {
  flex: none;
  margin-top: 1px;
}

.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 12px;
}
.tile {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tile-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
  color: var(--muted);
}
.tile-path {
  margin-top: -6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--muted);
}
.tile-value {
  font-size: 26px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.tile-value small {
  font-size: 15px;
  font-weight: 500;
  color: var(--muted);
}
.tile-hint {
  font-size: 13px;
  color: var(--muted);
}
.meter {
  height: 6px;
  border-radius: 3px;
  background: var(--segmented);
  overflow: hidden;
}
.meter span {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: var(--accent);
}
.meter span.warn {
  background: var(--warn);
}
.meter span.full {
  background: var(--danger);
}

.stack {
  display: flex;
  gap: 2px;
  height: 14px;
}
.segment {
  flex: 1 1 0;
  min-width: 2px;
}
.segment.first {
  border-radius: 4px 0 0 4px;
}
.segment.last {
  border-radius: 0 4px 4px 0;
}
.segment.first.last {
  border-radius: 4px;
}
.legend {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  font-weight: 500;
}
.swatch {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 3px;
}

.table-box {
  overflow-x: auto;
  margin: 0 -24px;
}
.table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13.5px;
}
.table th {
  padding: 8px 24px 8px 0;
  border-bottom: 1px solid var(--border);
  color: var(--muted);
  font-size: 12px;
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
}
.table td {
  padding: 10px 24px 10px 0;
  border-bottom: 1px solid var(--border-soft);
  white-space: nowrap;
}
.table th:first-child,
.table td:first-child {
  padding-left: 24px;
}
.table tr:last-child td {
  border-bottom: 0;
}
.table .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.table .wrap {
  white-space: normal;
  min-width: 220px;
}
.table .actions {
  text-align: right;
}
.strong-link {
  color: var(--text);
  font-weight: 500;
  text-decoration: none;
}
.strong-link:hover {
  color: var(--accent);
}
.total {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}
.bar {
  width: 110px;
  height: 6px;
  border-radius: 3px;
  background: var(--segmented);
  overflow: hidden;
}
.bar span {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: var(--accent);
}
.total .num {
  min-width: 56px;
  text-align: right;
}
.largest summary {
  cursor: pointer;
  font-weight: 500;
  padding: 4px 0 10px;
}

.activity {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 10px;
}
.activity-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border: 1px solid var(--border-soft);
  border-radius: var(--radius);
  background: var(--surface-subtle);
  font-size: 14px;
}
.activity-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
}
</style>
