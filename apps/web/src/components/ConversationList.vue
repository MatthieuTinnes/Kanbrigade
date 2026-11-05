<script setup lang="ts">
import type { Conversation } from '@kanbrigade/shared'
import { computed, nextTick, onMounted, onUnmounted, ref, toRef, useTemplateRef, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import ConversationActions from './ConversationActions.vue'
import ConversationRow from './ConversationRow.vue'
import { useConversationSearch } from '@/composables/useConversationSearch'
import { t } from '@/i18n'
import { groupConversations, normalize } from '@/lib/conversations'
import { useChatStore } from '@/stores/chat'
import { useProjectsStore } from '@/stores/projects'

/**
 * History of a project's conversations: search in titles and messages, filters, sections by date
 * (pinned first), and each line's menu. Side column of the chat page, whole screen on mobile.
 */
const props = defineProps<{ projectId: string; selectedId?: string; mobile?: boolean }>()
const emit = defineEmits<{ select: [id: string]; create: [] }>()

const chat = useChatStore()
const projects = useProjectsStore()
const search = useTemplateRef<HTMLInputElement>('search')

type Filter = 'all' | 'active' | 'tickets'
const FILTERS: Filter[] = ['all', 'active', 'tickets']

const query = ref('')
const filter = ref<Filter>('all')
const matches = useConversationSearch(toRef(props, 'projectId'), query)
const renaming = ref<string>()
const draft = ref('')
const error = ref<string>()

const project = computed(() => projects.byId(props.projectId))
const all = computed(() => chat.forProject(props.projectId))

function keep(conversation: Conversation): boolean {
  if (filter.value === 'active') return conversation.status !== 'idle'
  if (filter.value === 'tickets') return conversation.ticketCount > 0
  return true
}

const filtered = computed(() => all.value.filter(keep))
const searching = computed(() => query.value.trim().length > 0)
const byTitle = computed(() => {
  const needle = normalize(query.value.trim())
  return filtered.value.filter((c) => normalize(c.title).includes(needle))
})
/** Conversations found by their messages only, with the passage found. */
const byMessage = computed(() => {
  const shown = new Set(byTitle.value.map((c) => c.id))
  return matches.value
    .filter((m) => !shown.has(m.conversationId))
    .map((m) => ({ conversation: chat.conversations[m.conversationId], snippet: m.snippet }))
    .filter(
      (m): m is { conversation: Conversation; snippet: string } =>
        !!m.conversation && keep(m.conversation),
    )
})
const groups = computed(() => groupConversations(filtered.value))
const nothing = computed(() =>
  searching.value ? !byTitle.value.length && !byMessage.value.length : !groups.value.length,
)

watch(
  () => props.projectId,
  () => {
    query.value = ''
    filter.value = 'all'
  },
)

function startRename(conversation: Conversation) {
  renaming.value = conversation.id
  draft.value = conversation.title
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
  if (!title || title === chat.conversations[id]?.title) return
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
        <span class="mono project">{{ project?.name ?? projectId }}</span>
      </div>
      <button
        type="button"
        class="btn btn-primary new"
        :aria-label="t('chat.new')"
        @click="emit('create')"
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
                <ConversationRow :conversation="c" />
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
              <ConversationRow :conversation="m.conversation" :snippet="m.snippet" />
            </button>
          </div>
        </section>
      </template>
      <template v-else>
        <section v-for="group in groups" :key="group.id" class="group">
          <h3>{{ t(`chat.history.groups.${group.id}`) }}</h3>
          <div
            v-for="c in group.items"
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
                <ConversationRow :conversation="c" />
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
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0 12px 8px;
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
  margin: 0;
  padding: 6px 10px 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--subtle);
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
.mobile .filters {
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
