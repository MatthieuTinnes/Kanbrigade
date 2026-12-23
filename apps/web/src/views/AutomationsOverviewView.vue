<script setup lang="ts">
import { OVERVIEW_JOURNAL_LINES, TriggerType, type Automation } from '@kanbrigade/shared'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import AutomationRow from '@/components/AutomationRow.vue'
import AutomationTemplates from '@/components/AutomationTemplates.vue'
import ExecutionRow from '@/components/ExecutionRow.vue'
import JournalRow from '@/components/JournalRow.vue'
import ProjectBadge from '@/components/ProjectBadge.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import { useNow } from '@/composables/useNow'
import { isFailing, readsSource } from '@/lib/automations'
import { errorText } from '@/lib/errors'
import { dateTime, timeAgo } from '@/lib/format'
import { useAutomationsStore } from '@/stores/automations'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'

const route = useRoute()
const router = useRouter()
const now = useNow()
const isMobile = useIsMobile()
const projects = useProjectsStore()
const automations = useAutomationsStore()
const settings = useSettingsStore()
const error = ref<string>()

/** Runs a change; what the server kept shows either way. */
async function attempt(change: () => Promise<unknown>) {
  error.value = undefined
  try {
    await change()
  } catch (e) {
    error.value = (e as Error).message
  }
}

// A project created meanwhile, here or elsewhere, has its own state to read.
watch(
  () => projects.projects.length,
  () =>
    attempt(() =>
      Promise.all([
        automations.loadOverview(),
        automations.loadOpenExecutions(),
        settings.ensure(),
      ]),
    ),
  { immediate: true },
)
const loaded = computed(() => automations.overviewLoaded && settings.settings !== undefined)

// ── What is shown ──

const projectId = computed({
  get: () => (typeof route.query.projectId === 'string' ? route.query.projectId : ''),
  set: (id: string) => router.replace({ query: id ? { projectId: id } : {} }),
})
const scoped = <T extends { projectId: string }>(list: T[]) =>
  projectId.value ? list.filter((item) => item.projectId === projectId.value) : list

const waiting = computed(() => scoped(automations.allWaiting))
const active = computed(() => scoped(automations.allActive))
const shownProjects = computed(() =>
  projects.projects.filter((p) => !projectId.value || p.id === projectId.value),
)
const rules = computed(() => shownProjects.value.flatMap((p) => automations.rules[p.id] ?? []))

/** On a phone, what waits has its own tab; elsewhere it stays above the two others. */
type Tab = 'turn' | 'rules' | 'journal'
const chosen = ref<Tab>('turn')
const tabs = computed<Tab[]>(() =>
  isMobile.value ? ['turn', 'rules', 'journal'] : ['rules', 'journal'],
)
const tab = computed(() => (tabs.value.includes(chosen.value) ? chosen.value : 'rules'))
const showTurn = computed(() => !isMobile.value || tab.value === 'turn')

// ── Automations ──

type Filter = 'all' | 'on' | 'off' | 'failing'
const isOn = (a: Automation) => a.enabled && !automations.isOff(a.projectId)
const FILTERS: Record<Filter, (a: Automation) => boolean> = {
  all: () => true,
  on: isOn,
  off: (a) => !isOn(a),
  failing: (a) => isFailing(a, automations.status[a.projectId]),
}
const filters = Object.keys(FILTERS) as Filter[]
const filter = ref<Filter>('all')
const visible = computed(() => rules.value.filter(FILTERS[filter.value]))

const grouping = ref<'project' | 'trigger'>('project')
const byProject = computed(() =>
  shownProjects.value
    .map((project) => ({
      project,
      off: automations.isOff(project.id),
      forgeError: automations.status[project.id]?.error,
      rules: visible.value.filter((a) => a.projectId === project.id),
    }))
    .filter((group) => group.rules.length),
)
const byTrigger = computed(() =>
  TriggerType.options
    .map((type) => ({ type, rules: visible.value.filter((a) => a.trigger.type === type) }))
    .filter((group) => group.rules.length),
)

async function toggleProject(id: string, event: Event) {
  const box = event.target as HTMLInputElement
  await attempt(() => automations.updateSettings(id, { enabled: box.checked }))
  box.checked = !automations.isOff(id)
}

/** Next dates of the schedules, the closest first. */
const DATES = 5
const upcoming = computed(() =>
  rules.value
    .filter((a) => a.nextAt && Date.parse(a.nextAt) > now.value)
    .sort((a, b) => a.nextAt!.localeCompare(b.nextAt!))
    .slice(0, DATES),
)

// ── Forges ──

/** Projects whose forge the automations read. */
const watched = computed(() =>
  shownProjects.value
    .map((p) => p.id)
    .filter(
      (id) =>
        !automations.isOff(id) &&
        automations.rules[id]?.some((a) => a.enabled && readsSource(a, automations.status[id])),
    ),
)
/** The one read the longest ago speaks for all. */
const lastCheck = computed(
  () =>
    watched.value
      .map((id) => automations.status[id]?.lastAt)
      .filter((at) => at !== undefined)
      .sort()[0],
)
const checking = ref(false)
async function check() {
  checking.value = true
  await attempt(() => Promise.all(watched.value.map((id) => automations.poll(id))))
  checking.value = false
}

// ── New automation ──

const choosing = ref(false)
const target = ref('')
const targetId = computed(
  () =>
    projects.byId(target.value)?.id ||
    projects.byId(projectId.value)?.id ||
    projects.defaultProjectId,
)

// ── Journal ──

const PAGE = 30
const lines = ref(PAGE)
watch(projectId, () => (lines.value = PAGE))
/** Beyond this, a project whose journal was read in part could miss lines between the others. */
const journal = computed(() =>
  shownProjects.value
    .flatMap((p) => automations.journals[p.id] ?? [])
    .sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id)
    .slice(0, OVERVIEW_JOURNAL_LINES),
)
</script>

<template>
  <div>
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope">{{ $t('sidebar.allProjects') }}</span>
      </nav>
      <div class="row">
        <h1>{{ $t('nav.automations') }}</h1>
        <label for="automations-project" class="visually-hidden">{{ $t('sidebar.project') }}</label>
        <select id="automations-project" v-model="projectId" class="btn btn-md">
          <option value="">{{ $t('sidebar.allProjects') }}</option>
          <option v-for="p in projects.projects" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
        <span class="spacer"></span>
        <template v-if="watched.length">
          <span v-if="lastCheck && !isMobile" class="hint">
            {{ $t('automations.lastCheck', { ago: timeAgo(lastCheck, now) }) }}
          </span>
          <button class="btn" :disabled="checking" @click="check">
            {{ $t('automations.checkNow') }}
          </button>
        </template>
        <button
          v-if="rules.length"
          class="btn btn-primary new"
          :aria-expanded="choosing"
          :aria-label="$t('automations.new')"
          @click="choosing = !choosing"
        >
          <AppIcon name="plus" :size="16" />
          <template v-if="!isMobile">{{ $t('automations.new') }}</template>
        </button>
      </div>
      <div
        v-if="isMobile && loaded"
        role="group"
        :aria-label="$t('automations.overview.view')"
        class="segmented tabs"
      >
        <button
          v-for="key in tabs"
          :key="key"
          type="button"
          :aria-pressed="tab === key"
          @click="chosen = key"
        >
          {{ $t(`automations.overview.tabs.${key}`)
          }}<template v-if="key === 'turn' && waiting.length"> · {{ waiting.length }}</template>
        </button>
      </div>
    </header>

    <p v-if="error" class="error-text page-error" role="alert">{{ error }}</p>
    <p v-if="!loaded" class="empty">{{ error ? '' : $t('common.loading') }}</p>
    <div v-else class="page-body">
      <div class="page-main">
        <section v-if="!projects.projects.length" class="card empty">
          <p>{{ $t('projects.empty') }}</p>
          <RouterLink :to="{ name: 'project-new' }" class="btn btn-primary">
            {{ $t('projects.createFirst') }}
          </RouterLink>
        </section>
        <section v-else-if="!rules.length || choosing" aria-labelledby="new-title">
          <h2 id="new-title" class="section-title">
            {{ rules.length ? $t('automations.startFrom') : $t('automations.empty') }}
          </h2>
          <label class="target">
            {{ $t('automations.overview.inProject') }}
            <select
              class="input"
              :value="targetId"
              @change="target = ($event.target as HTMLSelectElement).value"
            >
              <option v-for="p in projects.projects" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
          </label>
          <AutomationTemplates
            v-if="targetId"
            :project-id="targetId"
            :forge="automations.status[targetId]?.forge ?? false"
          />
        </section>

        <section v-if="showTurn && waiting.length" aria-labelledby="waiting-title">
          <h2 id="waiting-title" class="section-title">
            {{ $t('automations.yourTurn') }} · {{ waiting.length }}
          </h2>
          <ExecutionRow v-for="e in waiting" :key="e.id" :execution="e" show-project />
        </section>
        <p v-else-if="isMobile && tab === 'turn' && rules.length" class="card empty">
          {{ $t('automations.overview.nothingWaiting') }}
        </p>

        <div v-if="!isMobile && (rules.length || journal.length)" class="toolbar">
          <div role="group" :aria-label="$t('automations.overview.view')" class="segmented">
            <button
              v-for="key in tabs"
              :key="key"
              type="button"
              :aria-pressed="tab === key"
              @click="chosen = key"
            >
              {{ $t(`automations.overview.tabs.${key}`) }}
            </button>
          </div>
        </div>

        <section v-if="tab === 'rules' && rules.length" :aria-label="$t('automations.list')">
          <div class="toolbar">
            <div
              role="group"
              :aria-label="$t('automations.overview.filterByState')"
              class="filters"
            >
              <button
                v-for="key in filters"
                :key="key"
                type="button"
                :aria-pressed="filter === key"
                @click="filter = key"
              >
                {{ $t(`automations.overview.filters.${key}`) }} ·
                {{ rules.filter(FILTERS[key]).length }}
              </button>
            </div>
            <span class="spacer"></span>
            <span id="group-by" class="hint">{{ $t('automations.overview.groupBy') }}</span>
            <div role="group" aria-labelledby="group-by" class="segmented">
              <button
                type="button"
                :aria-pressed="grouping === 'project'"
                @click="grouping = 'project'"
              >
                {{ $t('sidebar.project') }}
              </button>
              <button
                type="button"
                :aria-pressed="grouping === 'trigger'"
                @click="grouping = 'trigger'"
              >
                {{ $t('automations.overview.trigger') }}
              </button>
            </div>
          </div>
          <p v-if="!visible.length" class="card empty">
            {{ $t('automations.overview.noMatch') }}
          </p>

          <template v-if="grouping === 'project'">
            <article
              v-for="g in byProject"
              :key="g.project.id"
              class="card group"
              :aria-label="g.project.name"
            >
              <div class="group-head">
                <ProjectBadge :project-id="g.project.id" :size="26" />
                <h3>{{ g.project.name }}</h3>
                <span class="spacer"></span>
                <label class="check">
                  <input
                    type="checkbox"
                    role="switch"
                    :checked="!g.off"
                    :aria-label="$t('projects.automationsOf', { name: g.project.name })"
                    @change="toggleProject(g.project.id, $event)"
                  />
                  {{ g.off ? $t('automations.off') : $t('automations.on') }}
                </label>
                <RouterLink
                  :to="{ name: 'automations', params: { projectId: g.project.id } }"
                  class="btn btn-sm"
                  :aria-label="$t('automations.overview.openProject', { name: g.project.name })"
                >
                  {{ $t('automations.overview.open') }}
                </RouterLink>
              </div>
              <p v-if="g.off" class="banner">{{ $t('automations.overview.projectOff') }}</p>
              <p v-if="g.forgeError" class="banner danger">
                {{ $t('automations.forgeError', { error: errorText(g.forgeError) }) }}
                <RouterLink :to="{ name: 'settings' }">
                  {{ $t('automations.forgeSettings') }}
                </RouterLink>
              </p>
              <ul>
                <AutomationRow v-for="a in g.rules" :key="a.id" :automation="a" />
              </ul>
            </article>
          </template>
          <template v-else>
            <article
              v-for="g in byTrigger"
              :key="g.type"
              class="card group"
              :aria-label="$t(`automations.triggers.${g.type}.name`)"
            >
              <div class="group-head">
                <h3>{{ $t(`automations.triggers.${g.type}.name`) }}</h3>
                <span class="hint">{{ g.rules.length }}</span>
              </div>
              <ul>
                <AutomationRow v-for="a in g.rules" :key="a.id" :automation="a" show-project />
              </ul>
            </article>
          </template>
        </section>

        <section v-if="tab === 'journal'" :aria-label="$t('automations.journal')">
          <p v-if="!journal.length" class="card empty">{{ $t('automations.journalEmpty') }}</p>
          <ul v-else class="card journal">
            <JournalRow
              v-for="entry in journal.slice(0, lines)"
              :key="entry.id"
              :entry="entry"
              show-project
            />
          </ul>
          <button v-if="journal.length > lines" class="btn btn-sm more" @click="lines += PAGE">
            {{ $t('automations.journalMore') }}
          </button>
          <p v-else-if="journal.length === OVERVIEW_JOURNAL_LINES" class="hint more">
            {{ $t('automations.overview.journalEnd', { n: OVERVIEW_JOURNAL_LINES }) }}
          </p>
        </section>
      </div>

      <aside v-if="showTurn && rules.length" class="page-aside">
        <section aria-labelledby="active-title">
          <h2 id="active-title" class="section-title">
            {{ $t('automations.ongoing')
            }}<template v-if="active.length"> · {{ active.length }}</template>
          </h2>
          <ExecutionRow v-for="e in active" :key="e.id" :execution="e" show-project />
          <p v-if="!active.length" class="card none">
            {{ $t('automations.overview.nothingActive') }}
          </p>
        </section>
        <section v-if="upcoming.length" aria-labelledby="upcoming-title">
          <h2 id="upcoming-title" class="section-title">
            {{ $t('automations.overview.upcoming') }}
          </h2>
          <ul class="card upcoming">
            <li v-for="a in upcoming" :key="a.id">
              <span class="hint">{{ dateTime(a.nextAt!) }}</span>
              <RouterLink
                :to="{
                  name: 'automation',
                  params: { projectId: a.projectId, automationId: a.id },
                }"
              >
                {{ a.name }}
              </RouterLink>
              <ProjectBadge :project-id="a.projectId" tag class="hint" />
            </li>
          </ul>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.page-main > section,
.page-aside > section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.page-aside {
  flex-basis: 280px;
  gap: 20px;
}
.page-error {
  margin: 0;
  padding: 16px 32px 0;
}
.hint {
  margin: 0;
  font-size: 12px;
  color: var(--subtle);
}
.toolbar,
.filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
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
.target {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  color: var(--muted);
}
.group {
  overflow: hidden;
}
.group-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  min-height: 52px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--border-soft);
  background: var(--surface-muted);
}
.group-head h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.group-head .check {
  font-size: 13px;
  color: var(--muted);
}
.group ul,
.journal,
.upcoming {
  margin: 0;
  padding: 0;
  list-style: none;
}
.journal {
  padding: 0 16px;
}
.banner {
  margin: 0;
  padding: 8px 16px;
  background: var(--warn-soft);
  color: var(--warn-text);
  font-size: 13px;
}
.banner.danger {
  background: var(--danger-soft);
  color: var(--danger);
}
.banner a {
  color: inherit;
}
.none {
  margin: 0;
  padding: 14px 16px;
  font-size: 13px;
  color: var(--subtle);
}
.upcoming li {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 10px 16px;
}
.upcoming li + li {
  border-top: 1px solid var(--border-soft);
}
.upcoming a {
  color: var(--text);
  font-weight: 500;
  text-decoration: none;
}
.upcoming a:hover {
  text-decoration: underline;
}
.more {
  align-self: center;
}
@media (max-width: 720px) {
  .page-error {
    padding: 16px 16px 0;
  }
  /* The title and the new automation, then the project and the check. */
  .page-header .spacer {
    display: none;
  }
  .page-header h1 {
    order: -2;
    flex: 1 1 calc(100% - 60px);
  }
  .page-header .new {
    order: -1;
    width: 44px;
    height: 44px;
    padding: 0;
  }
  .tabs {
    width: 100%;
  }
  .tabs button {
    flex: 1;
    height: 40px;
  }
}
</style>
