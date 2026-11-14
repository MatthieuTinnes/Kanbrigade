<script setup lang="ts">
import { AGENT_LABELS, type ColumnId, type Ticket } from '@kanbrigade/shared'
import { computed, ref, useTemplateRef, watch, watchEffect } from 'vue'
import { useRouter } from 'vue-router'
import { VueDraggable, type SortableEvent } from 'vue-draggable-plus'
import AppIcon from '@/components/AppIcon.vue'
import NewTicketDialog from '@/components/NewTicketDialog.vue'
import ProjectSwitcher from '@/components/ProjectSwitcher.vue'
import QuestionBanner from '@/components/QuestionBanner.vue'
import TicketCard from '@/components/TicketCard.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import { useAutoColumns, useWorkflow } from '@/composables/useWorkflow'
import { clock } from '@/lib/format'
import { columnTitle, isActive, profileOf, roleName } from '@/lib/labels'
import { useChatStore } from '@/stores/chat'
import { useDevApksStore } from '@/stores/devApks'
import { useForgeStore } from '@/stores/forge'
import { useProjectsStore } from '@/stores/projects'
import { useQuestionsStore } from '@/stores/questions'
import { useRunsStore } from '@/stores/runs'
import { useTicketsStore } from '@/stores/tickets'

const props = defineProps<{ projectId: string }>()

const router = useRouter()
const isMobile = useIsMobile()
const projects = useProjectsStore()
const tickets = useTicketsStore()
const runs = useRunsStore()
const questions = useQuestionsStore()
const forge = useForgeStore()
const devApks = useDevApksStore()
const chat = useChatStore()
const project = computed(() => projects.byId(props.projectId))

const workflow = useWorkflow(() => props.projectId)
/** Columns whose agent starts when a ticket enters them. */
const autoColumns = useAutoColumns(() => props.projectId)
const isAuto = (id: ColumnId) => autoColumns.value.some((c) => c.id === id)
const title = (id: ColumnId) => columnTitle(id, workflow.value)

const view = ref<'board' | 'list' | 'archives'>('board')
const search = ref('')
const filter = ref<'all' | 'active' | 'question'>('all')
const error = ref<string>()
const newTicket = useTemplateRef<InstanceType<typeof NewTicketDialog>>('newTicket')
const mobileColumn = ref<ColumnId | 'archives'>(
  workflow.value.columns[1]?.id ?? workflow.value.entry,
)

// Tickets can only be read once the repository is cloned: reloaded when it is ready.
watch(
  () => [props.projectId, project.value?.status] as const,
  async ([id, status]) => {
    projects.lastProjectId = id
    error.value = undefined
    if (status === 'cloning' || status === 'error') return
    try {
      await tickets.load(id)
    } catch (e) {
      error.value = (e as Error).message
    }
  },
  { immediate: true },
)

// Project deleted (here or elsewhere): back home.
watch(
  () => projects.loaded && !project.value,
  (missing) => {
    if (missing) void router.replace({ name: 'home' })
  },
  { immediate: true },
)

const projectQuestions = computed(() => questions.forProject(props.projectId))

function matches(ticket: Ticket): boolean {
  const q = search.value.trim().toLowerCase()
  if (
    q &&
    !ticket.title.toLowerCase().includes(q) &&
    `#${ticket.id}` !== q &&
    String(ticket.id) !== q
  ) {
    return false
  }
  if (filter.value === 'question') return !!questions.forTicket(props.projectId, ticket.id)
  if (filter.value === 'active') {
    const run = runs.latest(props.projectId, ticket.id)
    return !!run && isActive(run)
  }
  return true
}

// Local copies handled by drag and drop, synced back from the store.
const columns = ref({} as Record<ColumnId, Ticket[]>)
watchEffect(() => {
  columns.value = Object.fromEntries(
    workflow.value.columns.map((c) => [
      c.id,
      tickets.column(props.projectId, c.id).filter(matches),
    ]),
  ) as Record<ColumnId, Ticket[]>
})

// The reviews of the tickets in a reviewing agent's column show on their card.
watchEffect(() => {
  for (const column of workflow.value.columns) {
    if (!column.agent || !profileOf(column.agent)?.tools.includes('submit_review')) continue
    for (const ticket of tickets.column(props.projectId, column.id)) {
      if (!runs.reviewsFor(props.projectId, ticket.id)) {
        void runs.loadReviews(props.projectId, ticket.id).catch(() => undefined)
      }
    }
  }
})

async function onDrop(status: ColumnId, event: SortableEvent) {
  const ticket = columns.value[status]?.[event.newIndex ?? 0]
  if (!ticket) return
  try {
    await tickets.move(props.projectId, ticket.id, status, event.newIndex ?? 0)
  } catch (e) {
    error.value = (e as Error).message
  }
}

const allTickets = computed(() =>
  tickets
    .board(props.projectId)
    .filter(matches)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
)

const archivedTickets = computed(() => tickets.archived(props.projectId).filter(matches))

async function unarchive(ticket: Ticket) {
  try {
    await tickets.unarchive(props.projectId, ticket.id)
  } catch (e) {
    error.value = (e as Error).message
  }
}
</script>

<template>
  <div class="board-page">
    <header class="topbar">
      <!-- On a computer, the project is switched from the sidebar. -->
      <ProjectSwitcher v-if="isMobile" :current="project?.name ?? projectId" />
      <nav v-else :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope scope-project">{{ $t('sidebar.project') }}</span>
        <strong class="project-name">{{ project?.name ?? projectId }}</strong>
      </nav>
      <span v-if="project" class="mono meta">
        {{ project.forge === 'other' ? 'git' : project.forge }} · {{ project.defaultBranch }} ·
        {{ $t('board.worktrees', project.worktreeCount) }}
      </span>
      <span class="spacer"></span>
      <div class="search">
        <AppIcon name="search" :size="16" :stroke-width="2" />
        <label for="search-ticket" class="visually-hidden">{{ $t('board.search') }}</label>
        <input
          id="search-ticket"
          v-model="search"
          type="search"
          :placeholder="$t('board.search')"
        />
      </div>
      <label for="board-filter" class="visually-hidden">{{ $t('board.filter') }}</label>
      <select id="board-filter" v-model="filter" class="btn filter">
        <option value="all">{{ $t('board.filters.all') }}</option>
        <option value="active">{{ $t('board.filters.active') }}</option>
        <option value="question">{{ $t('board.filters.question') }}</option>
      </select>
      <button
        v-if="!isMobile"
        type="button"
        class="btn"
        :aria-pressed="chat.panelOpen"
        :title="`${$t('nav.chatTitle')} ( c )`"
        @click="chat.panelOpen = !chat.panelOpen"
      >
        <AppIcon name="chat" :size="16" :stroke-width="2" />
        {{ $t('nav.chat') }}
      </button>
      <button type="button" class="btn btn-primary" @click="newTicket?.open()">
        <AppIcon name="plus" :size="16" :stroke-width="2.25" />
        {{ $t('newTicket.title') }}
      </button>
    </header>

    <QuestionBanner :questions="projectQuestions" />

    <p v-if="project?.status === 'cloning'" class="notice">{{ $t('board.cloning') }}</p>
    <p v-else-if="project?.status === 'error'" class="notice error-text">
      {{ $t('projects.cloneError', { error: project.error }) }}
    </p>
    <p v-if="error" class="notice error-text" role="alert">{{ error }}</p>
    <div v-if="project?.invalidTickets.length" class="notice error-text invalid-tickets">
      {{ $t('board.invalidTickets', project.invalidTickets.length) }}
      <ul>
        <li v-for="invalid in project.invalidTickets" :key="invalid.file">
          <code>{{ invalid.file }}</code> — {{ invalid.error }}
        </li>
      </ul>
    </div>

    <!-- Mobile: one column at a time -->
    <template v-if="isMobile">
      <div role="tablist" :aria-label="$t('board.columns')" class="mobile-tabs">
        <button
          v-for="column in workflow.columns"
          :key="column.id"
          type="button"
          role="tab"
          :aria-selected="mobileColumn === column.id"
          @click="mobileColumn = column.id"
        >
          {{ title(column.id) }} <span>{{ columns[column.id]?.length ?? 0 }}</span>
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="mobileColumn === 'archives'"
          @click="mobileColumn = 'archives'"
        >
          {{ $t('board.archives') }} <span>{{ archivedTickets.length }}</span>
        </button>
      </div>
      <div v-if="mobileColumn === 'archives'" class="mobile-list">
        <div v-for="ticket in archivedTickets" :key="ticket.id" class="mobile-item">
          <TicketCard
            :project-id="projectId"
            :ticket="ticket"
            :run="runs.latest(projectId, ticket.id)"
            :forge="forge.forTicket(projectId, ticket.id)"
            :dev-apk="devApks.forTicket(projectId, ticket.id)"
          />
        </div>
        <p v-if="!archivedTickets.length" class="empty">{{ $t('board.noArchive') }}</p>
      </div>
      <div v-else class="mobile-list">
        <div v-for="ticket in columns[mobileColumn]" :key="ticket.id" class="mobile-item">
          <TicketCard
            :project-id="projectId"
            :ticket="ticket"
            :run="runs.latest(projectId, ticket.id)"
            :question="questions.forTicket(projectId, ticket.id)"
            :reviews="runs.reviewsFor(projectId, ticket.id)"
            :forge="forge.forTicket(projectId, ticket.id)"
            :dev-apk="devApks.forTicket(projectId, ticket.id)"
            actions
          />
        </div>
        <p v-if="!columns[mobileColumn]?.length" class="empty">
          {{ $t('board.emptyColumn') }}
        </p>
      </div>
    </template>

    <template v-else>
      <div class="view-bar">
        <h1>{{ $t('nav.board') }}</h1>
        <div role="group" :aria-label="$t('board.view')" class="segmented">
          <button type="button" :aria-pressed="view === 'board'" @click="view = 'board'">
            {{ $t('nav.board') }}
          </button>
          <button type="button" :aria-pressed="view === 'list'" @click="view = 'list'">
            {{ $t('board.list') }}
          </button>
          <button type="button" :aria-pressed="view === 'archives'" @click="view = 'archives'">
            {{ $t('board.archives') }}
          </button>
          <button
            type="button"
            :aria-pressed="false"
            @click="router.push({ name: 'runs', query: { projectId } })"
          >
            {{ $t('nav.runs') }}
          </button>
        </div>
      </div>

      <div v-if="view === 'board'" class="board-scroll">
        <div
          class="board"
          :style="{ gridTemplateColumns: `repeat(${workflow.columns.length}, minmax(208px, 1fr))` }"
        >
          <section v-for="column in workflow.columns" :key="column.id" class="column">
            <div class="column-head">
              <h2>{{ title(column.id) }}</h2>
              <span>{{ columns[column.id]?.length ?? 0 }}</span>
            </div>
            <div v-if="column.agent && project && isAuto(column.id)" class="hint">
              <AppIcon name="bolt" :size="14" :stroke-width="2" />
              {{ $t('board.startsAgent', { role: roleName(column.agent) }) }}
              <template v-if="project.defaultAgents[column.agent]">
                · {{ AGENT_LABELS[project.defaultAgents[column.agent]!] }}
              </template>
            </div>
            <VueDraggable
              :model-value="columns[column.id] ?? []"
              group="tickets"
              class="cards"
              :animation="150"
              filter=".question, .question *"
              :prevent-on-filter="false"
              @update:model-value="(list: Ticket[]) => (columns[column.id] = list)"
              @add="onDrop(column.id, $event)"
              @update="onDrop(column.id, $event)"
            >
              <TicketCard
                v-for="ticket in columns[column.id]"
                :key="ticket.id"
                :project-id="projectId"
                :ticket="ticket"
                :run="runs.latest(projectId, ticket.id)"
                :question="questions.forTicket(projectId, ticket.id)"
                :reviews="runs.reviewsFor(projectId, ticket.id)"
                :forge="forge.forTicket(projectId, ticket.id)"
                :dev-apk="devApks.forTicket(projectId, ticket.id)"
              />
            </VueDraggable>
          </section>
        </div>
      </div>

      <div v-else-if="view === 'archives'" class="list-wrap">
        <p class="archive-hint">
          {{
            project?.archiveAfterDays
              ? $t('board.archiveHint', project.archiveAfterDays)
              : $t('board.archiveHintNever')
          }}
        </p>
        <table class="card list">
          <thead>
            <tr>
              <th scope="col">{{ $t('runs.columns.ticket') }}</th>
              <th scope="col">{{ $t('run.branch') }}</th>
              <th scope="col">{{ $t('board.doneAt') }}</th>
              <th scope="col">{{ $t('board.archivedAt') }}</th>
              <th scope="col">
                <span class="visually-hidden">{{ $t('common.actions') }}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="ticket in archivedTickets" :key="ticket.id">
              <td>
                <RouterLink :to="{ name: 'ticket', params: { projectId, ticketId: ticket.id } }">
                  <span class="mono id">#{{ ticket.id }}</span> {{ ticket.title }}
                </RouterLink>
              </td>
              <td class="mono small">{{ ticket.branch }}</td>
              <td>{{ clock(ticket.doneAt ?? ticket.updatedAt) }}</td>
              <td>{{ clock(ticket.archivedAt) }}</td>
              <td class="row-action">
                <button type="button" class="btn btn-sm" @click="unarchive(ticket)">
                  {{ $t('ticket.unarchive') }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="!archivedTickets.length" class="empty">{{ $t('board.noArchive') }}</p>
      </div>

      <div v-else class="list-wrap">
        <table class="card list">
          <thead>
            <tr>
              <th scope="col">{{ $t('runs.columns.ticket') }}</th>
              <th scope="col">{{ $t('statusPill.column') }}</th>
              <th scope="col">{{ $t('models.agent') }}</th>
              <th scope="col">{{ $t('run.branch') }}</th>
              <th scope="col">{{ $t('board.updated') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="ticket in allTickets" :key="ticket.id">
              <td>
                <RouterLink :to="{ name: 'ticket', params: { projectId, ticketId: ticket.id } }">
                  <span class="mono id">#{{ ticket.id }}</span> {{ ticket.title }}
                </RouterLink>
              </td>
              <td>{{ title(ticket.status) }}</td>
              <td>
                <template v-if="runs.latest(projectId, ticket.id)">
                  {{ AGENT_LABELS[runs.latest(projectId, ticket.id)!.agent] }}
                </template>
              </td>
              <td class="mono small">{{ ticket.branch }}</td>
              <td>{{ clock(ticket.updatedAt) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="!allTickets.length" class="empty">{{ $t('board.empty') }}</p>
      </div>
    </template>

    <NewTicketDialog ref="newTicket" :project-id="projectId" />
  </div>
</template>

<style scoped>
.board-page {
  display: flex;
  flex-direction: column;
  min-height: 100%;
}
.topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 16px;
  padding: 14px 24px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
}
.project-name {
  color: var(--text);
  font-size: 15px;
}
.meta {
  font-size: 12px;
  color: var(--subtle);
}
.search {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 12px;
  width: 240px;
  max-width: 100%;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-subtle);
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
.filter {
  appearance: auto;
}
.notice {
  margin: 12px 24px 0;
}
.invalid-tickets ul {
  margin: 4px 0 0;
  padding-left: 20px;
}
.view-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 20px 24px 12px;
}
.view-bar h1 {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.board-scroll {
  overflow-x: auto;
  padding: 0 24px 32px;
}
.board {
  display: grid;
  gap: 12px;
  align-items: start;
}
.column {
  background: var(--column);
  border-radius: 12px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 560px;
}
.column-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 4px 4px 2px;
}
.column-head h2 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-secondary);
}
.column-head span {
  font-size: 12px;
  color: var(--subtle);
}
.hint {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 4px 4px;
  font-size: 12px;
  color: var(--muted);
}
.cards {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
  min-height: 80px;
}
.list-wrap {
  padding: 0 24px 32px;
  overflow-x: auto;
}
.archive-hint {
  margin: 0 0 12px;
  font-size: 13px;
  color: var(--muted);
}
.row-action {
  text-align: right;
}
.list {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  overflow: hidden;
}
.list th {
  text-align: left;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-muted);
}
.list td {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border-soft);
}
.list a {
  color: var(--text);
  text-decoration: none;
  font-weight: 500;
}
.id {
  color: var(--subtle);
  font-size: 12px;
}
.small {
  font-size: 12px;
  color: var(--subtle);
}

/* Mobile */
.mobile-tabs {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding: 12px 16px 4px;
}
.mobile-tabs button {
  flex: 0 0 auto;
  height: 36px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  font-size: 13px;
  font-weight: 500;
}
.mobile-tabs button span {
  color: var(--subtle);
}
.mobile-tabs button[aria-selected='true'] {
  background: var(--rail-selected);
  border-color: var(--rail-selected);
  color: var(--on-rail);
}
.mobile-tabs button[aria-selected='true'] span {
  color: var(--rail-icon);
}
.mobile-list {
  padding: 12px 16px 24px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.mobile-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

@media (max-width: 720px) {
  .topbar {
    padding: 12px 16px;
  }
  .search {
    width: 100%;
  }
  .meta,
  .filter {
    display: none;
  }
}
</style>
