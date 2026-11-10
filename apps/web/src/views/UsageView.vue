<script setup lang="ts">
import { AGENT_LABELS, type TokenUsage, type UsageStats } from '@kanbrigade/shared'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { api } from '@/api/client'
import { dayShort, percent, tokenCount, tokenDetails, tokens, usd } from '@/lib/format'
import { roleLabel } from '@/lib/labels'
import { useProjectsStore } from '@/stores/projects'

const PERIODS = ['7d', '30d', '90d', 'all'] as const
type Period = (typeof PERIODS)[number]
const DAYS: Record<Exclude<Period, 'all'>, number> = { '7d': 7, '30d': 30, '90d': 90 }

const route = useRoute()
const router = useRouter()
const projects = useProjectsStore()
const { t } = useI18n()

const projectId = computed({
  get: () => (typeof route.query.projectId === 'string' ? route.query.projectId : ''),
  set: (id: string) => router.replace({ query: { ...route.query, projectId: id || undefined } }),
})
const period = computed<Period>({
  get: () => {
    const p = route.query.period
    return PERIODS.find((x) => x === p) ?? '30d'
  },
  set: (p) => router.replace({ query: { ...route.query, period: p === '30d' ? undefined : p } }),
})

const stats = ref<UsageStats>()
const error = ref('')
const loading = ref(false)
let request = 0

/** Start of the period: local midnight, `n - 1` days back; absent bounds mean "everything". */
function bounds(p: Period) {
  if (p === 'all') return { from: new Date(0).toISOString() }
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - DAYS[p] + 1)
  return { from: start.toISOString() }
}

async function load() {
  const current = ++request
  loading.value = true
  try {
    const result = await api.usage({
      ...bounds(period.value),
      projectId: projectId.value || undefined,
      tz: -new Date().getTimezoneOffset(),
    })
    if (current !== request) return
    stats.value = result
    error.value = ''
  } catch (e) {
    if (current !== request) return
    error.value = t('usage.loadFailed', { error: (e as Error).message })
  } finally {
    if (current === request) loading.value = false
  }
}
watch([projectId, period], load, { immediate: true })

const total = computed(() => stats.value?.totals)
const empty = computed(
  () =>
    !!total.value &&
    total.value.runs === 0 &&
    total.value.tokens.input === 0 &&
    total.value.tokens.output === 0 &&
    total.value.costUsd === 0,
)

const weight = (u: TokenUsage) => u.input + u.output
const totalWeight = computed(() => (total.value ? weight(total.value.tokens) : 0))
const share = (u: TokenUsage) => percent(totalWeight.value ? weight(u) / totalWeight.value : NaN)

const cacheTotal = computed(() => {
  const u = total.value?.tokens
  return u && (u.cacheRead !== undefined || u.cacheWrite !== undefined)
    ? (u.cacheRead ?? 0) + (u.cacheWrite ?? 0)
    : undefined
})

// Histogram
const BAR = 12
const GAP = 3
const HEIGHT = 160
const days = computed(() => stats.value?.byDay ?? [])
const peak = computed(() => Math.max(1, ...days.value.map((d) => weight(d.tokens))))
const bars = computed(() =>
  days.value.map((d, i) => {
    const input = (d.tokens.input / peak.value) * HEIGHT
    const output = (d.tokens.output / peak.value) * HEIGHT
    return { day: d, x: i * (BAR + GAP), input, output }
  }),
)
const chartWidth = computed(() => Math.max(1, days.value.length) * (BAR + GAP))
const active = ref<number>()
const shown = computed(() => (active.value === undefined ? undefined : days.value[active.value]))
const barLabel = (d: UsageStats['byDay'][number]) =>
  t('usage.chart.bar', {
    day: dayShort(d.day),
    input: tokenCount(d.tokens.input),
    output: tokenCount(d.tokens.output),
    cost: usd(d.costUsd),
  })
watch([days], () => (active.value = undefined))

const profileName = (p: UsageStats['byProfile'][number]) =>
  p.source === 'chat' ? t('usage.chat') : roleLabel(p.profile)
const modelName = (m: UsageStats['byModel'][number]) =>
  `${AGENT_LABELS[m.agent]} · ${m.model || t('runs.defaultModel')}`
</script>

<template>
  <div>
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope">{{ $t('sidebar.allProjects') }}</span>
      </nav>
      <div class="row">
        <h1>{{ $t('usage.title') }}</h1>
        <label for="usage-project" class="visually-hidden">{{ $t('sidebar.project') }}</label>
        <select id="usage-project" v-model="projectId" class="btn btn-md">
          <option value="">{{ $t('sidebar.allProjects') }}</option>
          <option v-for="p in projects.projects" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
        <span class="spacer"></span>
        <div role="group" :aria-label="$t('usage.period')" class="periods">
          <button
            v-for="p in PERIODS"
            :key="p"
            type="button"
            :aria-pressed="period === p"
            @click="period = p"
          >
            {{ $t(`usage.periods.${p}`) }}
          </button>
        </div>
      </div>
    </header>

    <div class="body">
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-else-if="!stats" class="muted">…</p>
      <template v-else-if="total">
        <p v-if="empty" class="card empty">{{ $t('usage.empty') }}</p>
        <template v-else>
          <section class="tiles" :aria-busy="loading">
            <div class="card tile" :title="tokenDetails(total.tokens) || undefined">
              <span class="label">{{ $t('usage.tiles.input') }}</span>
              <strong>{{ tokenCount(total.tokens.input) }}</strong>
            </div>
            <div class="card tile" :title="tokenDetails(total.tokens) || undefined">
              <span class="label">{{ $t('usage.tiles.output') }}</span>
              <strong>{{ tokenCount(total.tokens.output) }}</strong>
            </div>
            <div class="card tile" :title="tokenDetails(total.tokens) || undefined">
              <span class="label">{{ $t('usage.tiles.cache') }}</span>
              <strong>{{ cacheTotal === undefined ? '—' : tokenCount(cacheTotal) }}</strong>
              <span v-if="cacheTotal !== undefined" class="detail">
                {{
                  $t('usage.tiles.cacheDetail', {
                    read: tokenCount(total.tokens.cacheRead ?? 0),
                    written: tokenCount(total.tokens.cacheWrite ?? 0),
                  })
                }}
              </span>
            </div>
            <div class="card tile">
              <span class="label">{{ $t('usage.tiles.cost') }}</span>
              <strong>{{ usd(total.costUsd) }}</strong>
            </div>
            <div class="card tile">
              <span class="label">{{ $t('usage.tiles.runs') }}</span>
              <strong>{{ total.runs }}</strong>
            </div>
          </section>

          <section class="card chart" :aria-label="$t('usage.chart.title')">
            <div class="chart-head">
              <h2>{{ $t('usage.chart.title') }}</h2>
              <span class="legend">
                <span class="swatch in" aria-hidden="true"></span>{{ $t('usage.chart.input') }}
                <span class="swatch out" aria-hidden="true"></span>{{ $t('usage.chart.output') }}
              </span>
            </div>
            <div class="scroll">
              <svg
                role="group"
                :viewBox="`0 0 ${chartWidth} ${HEIGHT}`"
                :style="{ minWidth: `${Math.min(days.length * 14, 1400)}px` }"
                preserveAspectRatio="none"
                @mouseleave="active = undefined"
              >
                <g
                  v-for="(bar, i) in bars"
                  :key="bar.day.day"
                  class="bar"
                  :class="{ on: active === i }"
                  tabindex="0"
                  role="img"
                  :aria-label="barLabel(bar.day)"
                  @mouseenter="active = i"
                  @focus="active = i"
                  @click="active = i"
                >
                  <rect :x="bar.x" y="0" :width="BAR" :height="HEIGHT" class="hit" />
                  <rect
                    :x="bar.x"
                    :y="HEIGHT - bar.input - bar.output"
                    :width="BAR"
                    :height="bar.output"
                    class="out"
                  />
                  <rect
                    :x="bar.x"
                    :y="HEIGHT - bar.input"
                    :width="BAR"
                    :height="bar.input"
                    class="in"
                  />
                </g>
              </svg>
            </div>
            <p class="readout" aria-live="polite">
              {{ shown ? barLabel(shown) : $t('usage.chart.hint') }}
            </p>
          </section>

          <section v-if="!projectId" class="card table-wrap">
            <h2>{{ $t('usage.tables.project') }}</h2>
            <table>
              <thead>
                <tr>
                  <th scope="col">{{ $t('usage.columns.name') }}</th>
                  <th scope="col">{{ $t('usage.columns.tokens') }}</th>
                  <th scope="col">{{ $t('usage.columns.cost') }}</th>
                  <th scope="col">{{ $t('usage.columns.share') }}</th>
                  <th scope="col">{{ $t('usage.columns.runs') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="p in stats.byProject" :key="p.projectId">
                  <td>{{ p.name }}</td>
                  <td class="nowrap" :title="tokenDetails(p.tokens)">{{ tokens(p.tokens) }}</td>
                  <td class="nowrap">{{ usd(p.costUsd) }}</td>
                  <td class="nowrap">{{ share(p.tokens) }}</td>
                  <td>{{ p.runs }}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section class="card table-wrap">
            <h2>{{ $t('usage.tables.profile') }}</h2>
            <table>
              <thead>
                <tr>
                  <th scope="col">{{ $t('usage.columns.name') }}</th>
                  <th scope="col">{{ $t('usage.columns.tokens') }}</th>
                  <th scope="col">{{ $t('usage.columns.cost') }}</th>
                  <th scope="col">{{ $t('usage.columns.share') }}</th>
                  <th scope="col">{{ $t('usage.columns.runs') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="p in stats.byProfile" :key="`${p.source}:${p.profile}`">
                  <td>{{ profileName(p) }}</td>
                  <td class="nowrap" :title="tokenDetails(p.tokens)">{{ tokens(p.tokens) }}</td>
                  <td class="nowrap">{{ usd(p.costUsd) }}</td>
                  <td class="nowrap">{{ share(p.tokens) }}</td>
                  <td>{{ p.source === 'chat' ? '—' : p.runs }}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section class="card table-wrap">
            <h2>{{ $t('usage.tables.model') }}</h2>
            <table>
              <thead>
                <tr>
                  <th scope="col">{{ $t('usage.columns.name') }}</th>
                  <th scope="col">{{ $t('usage.columns.tokens') }}</th>
                  <th scope="col">{{ $t('usage.columns.cost') }}</th>
                  <th scope="col">{{ $t('usage.columns.share') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="m in stats.byModel" :key="`${m.agent}:${m.model}`">
                  <td>{{ modelName(m) }}</td>
                  <td class="nowrap" :title="tokenDetails(m.tokens)">{{ tokens(m.tokens) }}</td>
                  <td class="nowrap">{{ usd(m.costUsd) }}</td>
                  <td class="nowrap">{{ share(m.tokens) }}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section v-if="stats.topTickets.length" class="card table-wrap">
            <h2>{{ $t('usage.tables.tickets') }}</h2>
            <table>
              <thead>
                <tr>
                  <th scope="col">{{ $t('runs.columns.ticket') }}</th>
                  <th scope="col">{{ $t('usage.columns.tokens') }}</th>
                  <th scope="col">{{ $t('usage.columns.cost') }}</th>
                  <th scope="col">{{ $t('usage.columns.share') }}</th>
                  <th scope="col">{{ $t('usage.columns.runs') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="k in stats.topTickets" :key="`${k.projectId}:${k.ticketId}`">
                  <td>
                    <RouterLink
                      :to="{
                        name: 'ticket',
                        params: { projectId: k.projectId, ticketId: k.ticketId },
                      }"
                      class="ticket"
                    >
                      <span class="mono id">#{{ k.ticketId }}</span>
                      <span>{{ k.ticketTitle }}</span>
                    </RouterLink>
                  </td>
                  <td class="nowrap" :title="tokenDetails(k.tokens)">{{ tokens(k.tokens) }}</td>
                  <td class="nowrap">{{ usd(k.costUsd) }}</td>
                  <td class="nowrap">{{ share(k.tokens) }}</td>
                  <td>{{ k.runs }}</td>
                </tr>
              </tbody>
            </table>
          </section>
        </template>

        <p v-if="total.runsWithoutUsage > 0" class="note">{{ $t('usage.partial') }}</p>
        <p class="note">{{ $t('usage.costNote') }}</p>
      </template>
    </div>
  </div>
</template>

<style scoped>
.body {
  padding: 20px 32px 40px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.periods {
  display: flex;
  gap: 8px;
}
.periods button {
  height: 36px;
  padding: 0 14px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  font-size: 13px;
  font-weight: 500;
}
.periods button[aria-pressed='true'] {
  border-color: var(--rail-selected);
  background: var(--rail-selected);
  color: var(--on-rail);
  font-weight: 600;
}
.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 12px;
}
.tile {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.tile strong {
  font-size: 24px;
  font-weight: 650;
}
.label,
.detail {
  font-size: 12px;
  color: var(--muted);
}
.label {
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
h2 {
  font-size: 14px;
  font-weight: 600;
  margin: 0;
  padding: 14px 16px 0;
}
.chart-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding-right: 16px;
}
.legend {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted);
}
.swatch {
  width: 10px;
  height: 10px;
  border-radius: 2px;
  margin-left: 8px;
}
.swatch.in,
.in {
  background: var(--accent);
  fill: var(--accent);
}
.swatch.out,
.out {
  background: var(--warn);
  fill: var(--warn);
}
.scroll {
  overflow-x: auto;
  padding: 12px 16px 0;
}
svg {
  display: block;
  width: 100%;
  height: 180px;
}
.hit {
  fill: transparent;
}
.bar {
  outline: none;
}
.bar.on .in,
.bar:focus-visible .in {
  fill: var(--accent-strong);
}
.bar.on .out,
.bar:focus-visible .out {
  opacity: 0.8;
}
.bar:focus-visible .hit {
  stroke: var(--accent);
  stroke-width: 1;
}
.readout {
  margin: 0;
  padding: 8px 16px 14px;
  font-size: 13px;
  color: var(--muted);
  min-height: 20px;
}
.table-wrap {
  overflow-x: auto;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
  margin-top: 10px;
}
th {
  text-align: left;
  font-size: 12px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--muted);
  padding: 10px 16px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-muted);
  white-space: nowrap;
}
td {
  padding: 10px 16px;
  border-bottom: 1px solid var(--border-soft);
}
tr:last-child td {
  border-bottom: 0;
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
.nowrap {
  white-space: nowrap;
}
.empty,
.error {
  padding: 24px;
  text-align: center;
  color: var(--muted);
}
.error {
  color: var(--danger);
}
.muted,
.note {
  color: var(--subtle);
  font-size: 13px;
  margin: 0;
}
@media (max-width: 720px) {
  .body {
    padding: 16px;
  }
}
</style>
