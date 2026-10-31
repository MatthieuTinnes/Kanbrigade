<script setup lang="ts">
import {
  AGENT_LABELS,
  DEFAULT_COLUMNS,
  ROLE_LABELS,
  type ColumnId,
  type Ticket,
} from '@kanbrigade/shared'
import { computed, ref, useTemplateRef, watch, watchEffect } from 'vue'
import { useRouter } from 'vue-router'
import { VueDraggable, type SortableEvent } from 'vue-draggable-plus'
import AppIcon from '@/components/AppIcon.vue'
import NewTicketDialog from '@/components/NewTicketDialog.vue'
import ProjectSwitcher from '@/components/ProjectSwitcher.vue'
import QuestionBanner from '@/components/QuestionBanner.vue'
import TicketCard from '@/components/TicketCard.vue'
import { useAutoRoles } from '@/composables/useAutoRoles'
import { useIsMobile } from '@/composables/useIsMobile'
import { clock } from '@/lib/format'
import { isActive } from '@/lib/labels'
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

/** Étapes dont l'agent démarre quand un ticket entre dans leur colonne. */
const autoRoles = useAutoRoles(() => props.projectId)

const view = ref<'board' | 'list'>('board')
const search = ref('')
const filter = ref<'all' | 'active' | 'question'>('all')
const error = ref<string>()
const newTicket = useTemplateRef<InstanceType<typeof NewTicketDialog>>('newTicket')
const mobileColumn = ref<ColumnId>('spec')

// Les tickets ne sont lisibles qu'une fois le dépôt cloné : rechargés quand il est prêt.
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

// Projet supprimé (ici ou ailleurs) : retour à l'accueil.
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

// Copies locales manipulées par le drag & drop, resynchronisées depuis le store.
const columns = ref({} as Record<ColumnId, Ticket[]>)
watchEffect(() => {
  columns.value = Object.fromEntries(
    DEFAULT_COLUMNS.map((c) => [c.id, tickets.column(props.projectId, c.id).filter(matches)]),
  ) as Record<ColumnId, Ticket[]>
})

// Les reviews des tickets en review s'affichent sur leur carte.
watchEffect(() => {
  for (const ticket of tickets.column(props.projectId, 'review')) {
    if (!runs.reviewsFor(props.projectId, ticket.id)) {
      void runs.loadReviews(props.projectId, ticket.id).catch(() => undefined)
    }
  }
})

async function onDrop(status: ColumnId, event: SortableEvent) {
  const ticket = columns.value[status][event.newIndex ?? 0]
  if (!ticket) return
  try {
    await tickets.move(props.projectId, ticket.id, status, event.newIndex ?? 0)
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function moveTo(ticket: Ticket, status: ColumnId) {
  try {
    await tickets.move(
      props.projectId,
      ticket.id,
      status,
      tickets.column(props.projectId, status).length,
    )
  } catch (e) {
    error.value = (e as Error).message
  }
}

const allTickets = computed(() =>
  [...tickets.list(props.projectId)]
    .filter(matches)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
)
const columnTitle = (id: ColumnId) => DEFAULT_COLUMNS.find((c) => c.id === id)?.title ?? id
</script>

<template>
  <div class="board-page">
    <header class="topbar">
      <!-- Sur ordinateur, le projet se change depuis le menu latéral. -->
      <ProjectSwitcher v-if="isMobile" :current="project?.name ?? projectId" />
      <nav v-else aria-label="Fil d’Ariane" class="breadcrumb">
        <span class="scope scope-project">Projet</span>
        <strong class="project-name">{{ project?.name ?? projectId }}</strong>
      </nav>
      <span v-if="project" class="mono meta">
        {{ project.forge === 'other' ? 'git' : project.forge }} · {{ project.defaultBranch }} ·
        {{ project.worktreeCount }} worktree{{ project.worktreeCount > 1 ? 's' : '' }}
      </span>
      <span class="spacer"></span>
      <div class="search">
        <AppIcon name="search" :size="16" :stroke-width="2" />
        <label for="search-ticket" class="visually-hidden">Rechercher un ticket</label>
        <input
          id="search-ticket"
          v-model="search"
          type="search"
          placeholder="Rechercher un ticket"
        />
      </div>
      <label for="board-filter" class="visually-hidden">Filtrer</label>
      <select id="board-filter" v-model="filter" class="btn filter">
        <option value="all">Tous les tickets</option>
        <option value="active">Agent en cours</option>
        <option value="question">Question en attente</option>
      </select>
      <button
        v-if="!isMobile"
        type="button"
        class="btn"
        :aria-pressed="chat.panelOpen"
        title="Discussion avec l’agent ( c )"
        @click="chat.panelOpen = !chat.panelOpen"
      >
        <AppIcon name="chat" :size="16" :stroke-width="2" />
        Discuter
      </button>
      <button type="button" class="btn btn-primary" @click="newTicket?.open()">
        <AppIcon name="plus" :size="16" :stroke-width="2.25" />
        Nouveau ticket
      </button>
    </header>

    <QuestionBanner :questions="projectQuestions" />

    <p v-if="project?.status === 'cloning'" class="notice">Clonage du dépôt en cours…</p>
    <p v-else-if="project?.status === 'error'" class="notice error-text">
      Le clone a échoué : {{ project.error }}
    </p>
    <p v-if="error" class="notice error-text" role="alert">{{ error }}</p>

    <!-- Mobile : une colonne à la fois -->
    <template v-if="isMobile">
      <div role="tablist" aria-label="Colonnes" class="mobile-tabs">
        <button
          v-for="column in DEFAULT_COLUMNS"
          :key="column.id"
          type="button"
          role="tab"
          :aria-selected="mobileColumn === column.id"
          @click="mobileColumn = column.id"
        >
          {{ column.title }} <span>{{ columns[column.id]?.length ?? 0 }}</span>
        </button>
      </div>
      <div class="mobile-list">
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
          <label :for="`move-${ticket.id}`" class="visually-hidden"
            >Déplacer le ticket #{{ ticket.id }}</label
          >
          <select
            :id="`move-${ticket.id}`"
            class="input move"
            :value="ticket.status"
            @change="moveTo(ticket, ($event.target as HTMLSelectElement).value as ColumnId)"
          >
            <option v-for="column in DEFAULT_COLUMNS" :key="column.id" :value="column.id">
              → {{ column.title }}
            </option>
          </select>
        </div>
        <p v-if="!columns[mobileColumn]?.length" class="empty">Aucun ticket dans cette colonne.</p>
      </div>
    </template>

    <template v-else>
      <div class="view-bar">
        <h1>Tableau</h1>
        <div role="group" aria-label="Vue" class="segmented">
          <button type="button" :aria-pressed="view === 'board'" @click="view = 'board'">
            Tableau
          </button>
          <button type="button" :aria-pressed="view === 'list'" @click="view = 'list'">
            Liste
          </button>
          <button
            type="button"
            :aria-pressed="false"
            @click="router.push({ name: 'runs', query: { projectId } })"
          >
            Exécutions
          </button>
        </div>
      </div>

      <div v-if="view === 'board'" class="board-scroll">
        <div class="board">
          <section v-for="column in DEFAULT_COLUMNS" :key="column.id" class="column">
            <div class="column-head">
              <h2>{{ column.title }}</h2>
              <span>{{ columns[column.id]?.length ?? 0 }}</span>
            </div>
            <div v-if="column.role && project && autoRoles.includes(column.role)" class="hint">
              <AppIcon name="bolt" :size="14" :stroke-width="2" />
              Lance l’agent {{ ROLE_LABELS[column.role].toLowerCase() }} ·
              {{ AGENT_LABELS[project.defaultAgents[column.role]] }}
            </div>
            <VueDraggable
              v-model="columns[column.id]"
              group="tickets"
              class="cards"
              :animation="150"
              filter=".question, .question *"
              :prevent-on-filter="false"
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

      <div v-else class="list-wrap">
        <table class="card list">
          <thead>
            <tr>
              <th scope="col">Ticket</th>
              <th scope="col">Colonne</th>
              <th scope="col">Agent</th>
              <th scope="col">Branche</th>
              <th scope="col">Modifié</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="ticket in allTickets" :key="ticket.id">
              <td>
                <RouterLink :to="{ name: 'ticket', params: { projectId, ticketId: ticket.id } }">
                  <span class="mono id">#{{ ticket.id }}</span> {{ ticket.title }}
                </RouterLink>
              </td>
              <td>{{ columnTitle(ticket.status) }}</td>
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
        <p v-if="!allTickets.length" class="empty">Aucun ticket.</p>
      </div>
    </template>

    <NewTicketDialog ref="newTicket" :project-id="projectId" :auto-roles="autoRoles" />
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
  grid-template-columns: repeat(6, minmax(208px, 1fr));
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
.move {
  height: 36px;
  font-size: 13px;
  color: var(--muted);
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
