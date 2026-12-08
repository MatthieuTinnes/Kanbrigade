<script setup lang="ts">
import type { Conversation } from '@kanbrigade/shared'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import ConversationActions from './ConversationActions.vue'
import ConversationRow from './ConversationRow.vue'
import ProjectBadge from './ProjectBadge.vue'
import { useConversationSearch } from '@/composables/useConversationSearch'
import { t } from '@/i18n'
import { conversationTitle, groupConversations, normalize } from '@/lib/conversations'
import { useChatStore } from '@/stores/chat'
import { useProjectsStore } from '@/stores/projects'

/**
 * History of every project's conversations: the projects shown, search in titles and messages,
 * filters, sections by date (pinned first) or by project, and each line's menu. Side column of
 * the chat page, whole screen on mobile.
 */
const props = defineProps<{ selectedId?: string; mobile?: boolean }>()
const emit = defineEmits<{ select: [id: string]; create: [projectId?: string] }>()

const chat = useChatStore()
const projects = useProjectsStore()
const search = useTemplateRef<HTMLInputElement>('search')

type Filter = 'all' | 'active' | 'tickets'
const FILTERS: Filter[] = ['all', 'active', 'tickets']
type Grouping = 'date' | 'project'
const GROUPING_KEY = 'kanbrigade.chat.grouping'

function readGrouping(): Grouping {
  try {
    return localStorage.getItem(GROUPING_KEY) === 'project' ? 'project' : 'date'
  } catch {
    return 'date'
  }
}

/** Project shown, empty: every project. */
const scope = defineModel<string>('scope', { default: '' })
const query = ref('')
const filter = ref<Filter>('all')
const grouping = ref<Grouping>(readGrouping())
const matches = useConversationSearch(
  computed(() => scope.value || undefined),
  query,
)
const renaming = ref<string>()
const draft = ref('')
const error = ref<string>()

watch(grouping, (value) => {
  try {
    localStorage.setItem(GROUPING_KEY, value)
  } catch {
    // Storage unavailable (private browsing): not remembered.
  }
})

/** The conversations of the projects the user still has. */
const everyProject = computed(() => chat.all.filter((c) => projects.byId(c.projectId)))
const all = computed(() =>
  scope.value ? everyProject.value.filter((c) => c.projectId === scope.value) : everyProject.value,
)

/** The projects that have conversations, in the order of the project list. */
const scopes = computed(() =>
  projects.projects
    .map((p) => ({
      project: p,
      count: everyProject.value.filter((c) => c.projectId === p.id).length,
    }))
    .filter((s) => s.count || s.project.id === scope.value),
)

function keep(conversation: Conversation): boolean {
  if (filter.value === 'active') return conversation.status !== 'idle'
  if (filter.value === 'tickets') return conversation.ticketCount > 0
  return true
}

const filtered = computed(() => all.value.filter(keep))
const searching = computed(() => query.value.trim().length > 0)
const byTitle = computed(() => {
  const needle = normalize(query.value.trim())
  return filtered.value.filter((c) => normalize(conversationTitle(c)).includes(needle))
})
/** Conversations found by their messages only, with the passage found. */
const byMessage = computed(() => {
  const shown = new Set(byTitle.value.map((c) => c.id))
  return matches.value
    .filter((m) => !shown.has(m.conversationId))
    .map((m) => ({ conversation: chat.conversations[m.conversationId], snippet: m.snippet }))
    .filter(
      (m): m is { conversation: Conversation; snippet: string } =>
        !!m.conversation && projects.byId(m.conversation.projectId) !== undefined,
    )
    .filter(
      (m) => keep(m.conversation) && (!scope.value || m.conversation.projectId === scope.value),
    )
})

interface Section {
  id: string
  title: string
  /** Section of a project: its badge and a button to start a conversation in it. */
  projectId?: string
  items: Conversation[]
}

const sections = computed<Section[]>(() => {
  if (grouping.value === 'project') {
    return projects.projects
      .map((p) => ({
        id: p.id,
        title: p.name,
        projectId: p.id,
        items: filtered.value.filter((c) => c.projectId === p.id),
      }))
      .filter((section) => section.items.length)
  }
  return groupConversations(filtered.value).map((group) => ({
    id: group.id,
    title: t(`chat.history.groups.${group.id}`),
    items: group.items,
  }))
})
/** Lines say their project when nothing else does. */
const showProject = computed(() => !scope.value && grouping.value === 'date')
const nothing = computed(() =>
  searching.value ? !byTitle.value.length && !byMessage.value.length : !sections.value.length,
)

/** Conversations waiting for an answer, other than the one open: the oldest question first. */
const waiting = computed(() =>
  all.value.filter((c) => c.status === 'waiting_input' && c.id !== props.selectedId).reverse(),
)

const subtitle = computed(() =>
  scope.value ? (projects.byId(scope.value)?.name ?? scope.value) : t('chat.history.everyProject'),
)

function startRename(conversation: Conversation) {
  renaming.value = conversation.id
  draft.value = conversationTitle(conversation)
  error.value = undefined
  void nextTick(() => {
    const input = document.getElementById(`rename-${conversation.id}`) as HTMLInputElement | null
    input?.focus()
    input?.select()
  })
}

/** Renaming happens in the history's sections: the search is left. */
function renameFound(conversation: Conversation) {
  query.value = ''
  startRename(conversation)
}

async function saveRename() {
  const id = renaming.value
  if (!id) return
  renaming.value = undefined
  const title = draft.value.trim()
  const current = chat.conversations[id]
  if (!title || (current && title === conversationTitle(current))) return
  try {
    await chat.rename(id, title)
  } catch (e) {
    error.value = (e as Error).message
  }
}

function onSearchKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && query.value) {
    event.stopPropagation()
    query.value = ''
  }
}

/** « / » focuses the search, as long as the user is not typing elsewhere. */
function onGlobalKeydown(event: KeyboardEvent) {
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
  const target = event.target as HTMLElement
  if (target.closest('input, textarea, select, [contenteditable="true"], dialog')) return
  event.preventDefault()
  search.value?.focus()
}

onMounted(() => !props.mobile && window.addEventListener('keydown', onGlobalKeydown))
onUnmounted(() => window.removeEventListener('keydown', onGlobalKeydown))

defineExpose({ startRename })
</script>

<template>
  <section class="history" :class="{ mobile }" :aria-label="t('chat.history.label')">
    <header class="head">
      <div class="heading">
        <h2>{{ t('chat.history.title') }}</h2>
        <span class="mono project">{{ subtitle }}</span>
      </div>
      <button
        type="button"
        class="btn btn-primary new"
        :aria-label="t('chat.new')"
        @click="emit('create', scope || undefined)"
      >
        <AppIcon name="plus" :size="16" :stroke-width="2.2" />
        <span v-if="!mobile">{{ t('chat.history.new') }}</span>
      </button>
    </header>

    <div class="search">
      <label :for="`history-search-${mobile ? 'm' : 'd'}`" class="visually-hidden">{{
        t('chat.history.searchLabel')
      }}</label>
      <AppIcon name="search" :size="16" class="search-icon" />
      <input
        :id="`history-search-${mobile ? 'm' : 'd'}`"
        ref="search"
        v-model="query"
        type="search"
        class="input"
        :placeholder="t('chat.history.search')"
        autocomplete="off"
        @keydown="onSearchKeydown"
      />
      <kbd v-if="!mobile && !query" class="search-key" aria-hidden="true">/</kbd>
    </div>

    <div
      v-if="scopes.length > 1 || scope"
      class="scopes"
      role="group"
      :aria-label="t('chat.history.scopeLabel')"
    >
      <button type="button" class="filter" :aria-pressed="!scope" @click="scope = ''">
        {{ t('chat.history.allProjects') }}
        <span class="filter-count">{{ everyProject.length }}</span>
      </button>
      <button
        v-for="s in scopes"
        :key="s.project.id"
        type="button"
        class="filter scope"
        :aria-pressed="scope === s.project.id"
        @click="scope = s.project.id"
      >
        <ProjectBadge :project-id="s.project.id" :size="18" />
        <span class="scope-name">{{ s.project.name }}</span>
        <span class="filter-count">{{ s.count }}</span>
      </button>
    </div>

    <div class="filters-line">
      <div class="filters" role="group" :aria-label="t('chat.history.filterLabel')">
        <button
          v-for="id in FILTERS"
          :key="id"
          type="button"
          class="filter"
          :aria-pressed="filter === id"
          @click="filter = id"
        >
          {{ t(`chat.history.filters.${id}`) }}
        </button>
      </div>
      <div class="grouping" role="group" :aria-label="t('chat.history.groupLabel')">
        <button
          type="button"
          :aria-pressed="grouping === 'date'"
          :aria-label="t('chat.history.groupByDate')"
          :title="t('chat.history.groupByDate')"
          @click="grouping = 'date'"
        >
          <AppIcon name="calendar" :size="15" :stroke-width="2" />
        </button>
        <button
          type="button"
          :aria-pressed="grouping === 'project'"
          :aria-label="t('chat.history.groupByProject')"
          :title="t('chat.history.groupByProject')"
          @click="grouping = 'project'"
        >
          <AppIcon name="folder" :size="15" :stroke-width="2" />
        </button>
      </div>
    </div>

    <div v-if="waiting.length && !searching" class="waiting-wrap">
      <button type="button" class="waiting" @click="emit('select', waiting[0]!.id)">
        <span class="status-dot waiting_input" aria-hidden="true"></span>
        <span class="waiting-text">
          <span class="waiting-title">{{ t('chat.history.waitingTitle', waiting.length) }}</span>
          <span class="waiting-detail"
            >{{ projects.byId(waiting[0]!.projectId)?.name }} ·
            {{ conversationTitle(waiting[0]!) }}</span
          >
        </span>
        <AppIcon name="chevron-right" :size="16" :stroke-width="2" />
      </button>
    </div>

    <p v-if="error" class="error-text list-error" role="alert">{{ error }}</p>

    <div class="list">
      <template v-if="searching">
        <section v-if="byTitle.length" class="group">
          <h3>{{ t('chat.history.inTitles') }}</h3>
          <template v-for="c in byTitle" :key="c.id">
            <div class="row" :class="{ selected: c.id === selectedId, editing: renaming === c.id }">
              <button
                type="button"
                class="row-main"
                :aria-current="c.id === selectedId ? 'true' : undefined"
                @click="emit('select', c.id)"
              >
                <ConversationRow :conversation="c" :show-project="!scope" />
              </button>
              <ConversationActions :conversation="c" small @rename="renameFound(c)" />
            </div>
          </template>
        </section>
        <section v-if="byMessage.length" class="group">
          <h3>{{ t('chat.history.inMessages') }}</h3>
          <div
            v-for="m in byMessage"
            :key="m.conversation.id"
            class="row"
            :class="{ selected: m.conversation.id === selectedId }"
          >
            <button type="button" class="row-main" @click="emit('select', m.conversation.id)">
              <ConversationRow
                :conversation="m.conversation"
                :snippet="m.snippet"
                :show-project="!scope"
              />
            </button>
          </div>
        </section>
      </template>
      <template v-else>
        <section v-for="section in sections" :key="section.id" class="group">
          <h3 :class="{ 'project-head': section.projectId }">
            <ProjectBadge v-if="section.projectId" :project-id="section.projectId" :size="18" />
            <span class="group-title">{{ section.title }}</span>
            <button
              v-if="section.projectId"
              type="button"
              class="group-new"
              :aria-label="t('chat.history.newIn', { name: section.title })"
              :title="t('chat.history.newIn', { name: section.title })"
              @click="emit('create', section.projectId)"
            >
              <AppIcon name="plus" :size="14" :stroke-width="2.2" />
            </button>
          </h3>
          <div
            v-for="c in section.items"
            :key="c.id"
            class="row"
            :class="{ selected: c.id === selectedId, editing: renaming === c.id }"
          >
            <div v-if="renaming === c.id" class="rename">
              <label :for="`rename-${c.id}`" class="visually-hidden">{{
                t('chat.actions.titleLabel')
              }}</label>
              <input
                :id="`rename-${c.id}`"
                v-model="draft"
                class="input"
                maxlength="120"
                :title="t('chat.actions.renameHint')"
                @keydown.enter.prevent="saveRename"
                @keydown.esc.stop="renaming = undefined"
                @blur="saveRename"
              />
            </div>
            <template v-else>
              <button
                type="button"
                class="row-main"
                :aria-current="c.id === selectedId ? 'true' : undefined"
                @click="emit('select', c.id)"
              >
                <ConversationRow :conversation="c" :show-project="showProject" />
              </button>
              <ConversationActions :conversation="c" small @rename="startRename(c)" />
            </template>
          </div>
        </section>
      </template>
      <p v-if="nothing" class="nothing">
        {{
          searching
            ? t('chat.history.noMatch', { query: query.trim() })
            : all.length
              ? t('chat.history.noFilterMatch')
              : t('chat.history.empty')
        }}
      </p>
    </div>
  </section>
</template>

<style scoped>
.history {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  background: var(--surface-muted);
}
.head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 16px 12px 12px 16px;
}
.heading {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.project {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--subtle);
}
.new {
  height: 34px;
  padding: 0 12px 0 10px;
  font-size: 13px;
}
.search {
  position: relative;
  padding: 0 12px 8px;
}
.search-icon {
  position: absolute;
  left: 23px;
  top: 11px;
  color: var(--subtle);
  pointer-events: none;
}
.search .input {
  width: 100%;
  height: 38px;
  padding: 0 34px;
  font-size: 13px;
}
.search-key {
  position: absolute;
  right: 22px;
  top: 10px;
}
/* One line that scrolls sideways, however many projects: the list keeps its height. */
.scopes {
  display: flex;
  gap: 6px;
  padding: 0 12px 8px;
  overflow-x: auto;
  scrollbar-width: none;
  mask-image: linear-gradient(to right, #000 calc(100% - 24px), transparent);
}
.scopes .filter {
  flex: 0 0 auto;
}
.filters-line {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 12px 8px;
}
.filters {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.filter {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
}
.filter[aria-pressed='true'] {
  border-color: var(--text);
  background: var(--text);
  color: var(--surface);
}
.filter {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.filter.scope {
  max-width: 200px;
  padding-left: 4px;
}
.scope-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.filter-count {
  font-size: 11px;
  opacity: 0.75;
}
.grouping {
  flex: 0 0 auto;
  display: flex;
  padding: 2px;
  border-radius: var(--radius);
  background: var(--segmented);
}
.grouping button {
  width: 30px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  display: flex;
  align-items: center;
  justify-content: center;
}
.grouping button[aria-pressed='true'] {
  background: var(--segmented-active);
  color: var(--text);
}
.waiting-wrap {
  padding: 0 12px 8px;
}
.waiting {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--warn) 45%, var(--surface));
  border-radius: var(--radius);
  background: var(--warn-soft);
  color: var(--warn-text);
  text-align: left;
}
.waiting-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
  font-size: 12px;
}
.waiting-title {
  font-weight: 600;
}
.waiting-detail {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.list-error {
  margin: 0 16px 8px;
  font-size: 13px;
}
.list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 8px 16px;
}
.group {
  margin-top: 6px;
}
h3 {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 24px;
  margin: 0;
  padding: 6px 6px 4px 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--subtle);
}
.group-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.group-new {
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--subtle);
  display: flex;
  align-items: center;
  justify-content: center;
}
.group-new:hover {
  background: var(--surface-subtle);
  color: var(--text);
}
.row {
  position: relative;
  display: flex;
  align-items: center;
  border-radius: var(--radius);
}
.row:hover {
  background: var(--surface-subtle);
}
.row.selected {
  background: var(--accent-soft);
}
.row.selected :deep(.title) {
  color: var(--accent-strong);
}
.row-main {
  flex: 1;
  min-width: 0;
  display: flex;
  padding: 9px 10px;
  border: 0;
  border-radius: var(--radius);
  background: transparent;
  color: var(--text);
  text-align: left;
  font-size: 14px;
}
/* The menu button takes the date's place, on hover or focus. */
.row :deep(.trigger) {
  position: absolute;
  right: 6px;
  top: 6px;
  opacity: 0;
}
.row:hover :deep(.trigger),
.row:focus-within :deep(.trigger),
.row :deep(.trigger[aria-expanded='true']) {
  opacity: 1;
}
.row:hover :deep(.time),
.row:focus-within :deep(.time) {
  visibility: hidden;
}
.rename {
  flex: 1;
  padding: 4px;
}
.rename .input {
  width: 100%;
  height: 36px;
  border: 2px solid var(--accent);
}
.nothing {
  margin: 24px 10px;
  font-size: 13px;
  color: var(--subtle);
  text-align: center;
}

/* Mobile: whole screen, larger lines, the menu always visible (no hover). */
.mobile {
  background: var(--surface);
}
.mobile .head {
  padding: 14px 12px 6px 16px;
}
.mobile h2 {
  font-size: 22px;
  font-weight: 700;
}
.mobile .new {
  width: 44px;
  height: 44px;
  padding: 0;
  border-radius: 999px;
}
.mobile .search {
  padding: 8px 16px 10px;
}
.mobile .search-icon {
  left: 28px;
  top: 21px;
}
.mobile .search .input {
  height: 44px;
  font-size: 15px;
}
.mobile .scopes {
  padding: 0 16px 8px;
}
.mobile .scopes .filter {
  flex: 0 0 auto;
  height: 34px;
}
.mobile .filters-line,
.mobile .waiting-wrap {
  padding: 0 16px 8px;
}
.mobile .list {
  padding: 0 4px 16px;
}
.mobile .row-main {
  min-height: 60px;
  padding: 12px 48px 12px 12px;
  font-size: 15px;
}
.mobile .row :deep(.trigger) {
  opacity: 1;
  top: 50%;
  transform: translateY(-50%);
  border: 0;
  background: transparent;
  width: 40px;
  height: 40px;
}
.mobile .row :deep(.time) {
  visibility: visible;
}
</style>
