<script setup lang="ts">
import { AGENT_LABELS, type Conversation } from '@kanbrigade/shared'
import { computed, nextTick, ref, toRef, useTemplateRef, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import ConversationRow from './ConversationRow.vue'
import { useConversationSearch } from '@/composables/useConversationSearch'
import { useDismiss } from '@/composables/useDismiss'
import { t } from '@/i18n'
import { conversationTitle, normalize } from '@/lib/conversations'
import { usd } from '@/lib/format'
import { useChatStore } from '@/stores/chat'
import { useProjectsStore } from '@/stores/projects'

/**
 * Title of the chat panel, which opens the list of the project's conversations: the recent ones,
 * or those whose title or messages hold what the user types.
 */
const props = defineProps<{ projectId: string; conversation?: Conversation }>()
const emit = defineEmits<{ select: [id: string]; openPage: [] }>()

const chat = useChatStore()
const projects = useProjectsStore()
const root = useTemplateRef<HTMLElement>('root')
const trigger = useTemplateRef<HTMLButtonElement>('trigger')
const search = useTemplateRef<HTMLInputElement>('search')
const open = ref(false)
const query = ref('')
const active = ref(0)

useDismiss(root, open)

const RECENT = 6

const all = computed(() => chat.forProject(props.projectId))
const matches = useConversationSearch(toRef(props, 'projectId'), query)

interface Option {
  conversation: Conversation
  snippet?: string
}

const sections = computed<{ id: string; label: string; options: Option[] }[]>(() => {
  const q = normalize(query.value.trim())
  if (!q) {
    const pinned = all.value.filter((c) => c.pinned)
    const recent = all.value.filter((c) => !c.pinned).slice(0, RECENT)
    return [
      { id: 'pinned', label: t('chat.history.groups.pinned'), options: pinned },
      { id: 'recent', label: t('chat.history.recent'), options: recent },
    ]
      .map((s) => ({ ...s, options: s.options.map((conversation) => ({ conversation })) }))
      .filter((s) => s.options.length)
  }
  const byTitle = all.value.filter((c) => normalize(conversationTitle(c)).includes(q))
  const shown = new Set(byTitle.map((c) => c.id))
  const byMessage = matches.value
    .filter((m) => !shown.has(m.conversationId) && chat.conversations[m.conversationId])
    .map((m) => ({ conversation: chat.conversations[m.conversationId]!, snippet: m.snippet }))
  return [
    {
      id: 'titles',
      label: t('chat.history.inTitles'),
      options: byTitle.map((conversation) => ({ conversation })),
    },
    { id: 'messages', label: t('chat.history.inMessages'), options: byMessage },
  ].filter((s) => s.options.length)
})
const options = computed(() => sections.value.flatMap((s) => s.options))

watch(query, () => (active.value = 0))

const meta = computed(() => {
  const c = props.conversation
  const names = [
    projects.byId(props.projectId)?.name ?? props.projectId,
    ...(c?.linkedProjectIds ?? []).map((id) => `+ ${projects.byId(id)?.name ?? id}`),
  ]
  if (c) names.push(AGENT_LABELS[c.agent])
  if (c?.costUsd !== undefined) names.push(usd(c.costUsd))
  return names.join(' · ')
})

function toggle() {
  if (open.value) return close()
  open.value = true
  query.value = ''
  const index = options.value.findIndex((o) => o.conversation.id === props.conversation?.id)
  active.value = Math.max(0, index)
  void nextTick(() => search.value?.focus())
}

function close(refocus = false) {
  open.value = false
  if (refocus) trigger.value?.focus()
}

function pick(option: Option | undefined) {
  if (!option) return
  emit('select', option.conversation.id)
  close(true)
}

function onKeydown(event: KeyboardEvent) {
  const count = options.value.length
  if (event.key === 'Escape') {
    event.stopPropagation()
    close(true)
  } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && count) {
    event.preventDefault()
    active.value = (active.value + (event.key === 'ArrowDown' ? 1 : count - 1)) % count
    document.getElementById(`switcher-option-${active.value}`)?.scrollIntoView({ block: 'nearest' })
  } else if (event.key === 'Enter') {
    event.preventDefault()
    pick(options.value[active.value])
  }
}

const indexOf = (option: Option) => options.value.indexOf(option)
</script>

<template>
  <div ref="root" class="switcher" @keydown="open && onKeydown($event)">
    <button
      ref="trigger"
      type="button"
      class="trigger"
      aria-haspopup="dialog"
      :aria-expanded="open"
      :title="t('chat.switcher')"
      @click="toggle"
    >
      <span class="title-line">
        <span class="title">{{
          conversation ? conversationTitle(conversation) : t('chat.new')
        }}</span>
        <AppIcon name="chevron-down" :size="15" :stroke-width="2" class="chevron" />
      </span>
      <span class="meta">{{ meta }}</span>
    </button>

    <div v-if="open" class="popover dropdown" role="dialog" :aria-label="t('chat.switcher')">
      <div class="search">
        <label for="switcher-search" class="visually-hidden">{{
          t('chat.history.searchLabel')
        }}</label>
        <AppIcon name="search" :size="16" class="search-icon" />
        <input
          id="switcher-search"
          ref="search"
          v-model="query"
          type="search"
          class="input"
          role="combobox"
          aria-autocomplete="list"
          aria-controls="switcher-options"
          :aria-expanded="options.length > 0"
          :aria-activedescendant="options.length ? `switcher-option-${active}` : undefined"
          :placeholder="t('chat.history.search')"
          autocomplete="off"
        />
      </div>
      <div id="switcher-options" class="options" role="listbox">
        <div v-for="section in sections" :key="section.id" role="group" :aria-label="section.label">
          <div class="popover-section" aria-hidden="true">{{ section.label }}</div>
          <div
            v-for="option in section.options"
            :id="`switcher-option-${indexOf(option)}`"
            :key="option.conversation.id"
            role="option"
            class="option"
            :class="{
              active: indexOf(option) === active,
              current: option.conversation.id === conversation?.id,
            }"
            :aria-selected="indexOf(option) === active"
            @mousedown.prevent="pick(option)"
            @mousemove="active = indexOf(option)"
          >
            <ConversationRow :conversation="option.conversation" :snippet="option.snippet" />
          </div>
        </div>
        <p v-if="!options.length" class="nothing">
          {{
            query.trim()
              ? t('chat.history.noMatch', { query: query.trim() })
              : t('chat.history.empty')
          }}
        </p>
      </div>
      <div class="popover-footer">
        <span class="keys"
          ><kbd>↑</kbd> <kbd>↓</kbd> <kbd>↵</kbd> {{ t('chat.history.open') }}</span
        >
        <button type="button" class="see-all" @click="(close(), emit('openPage'))">
          {{ t('chat.history.all', { n: all.length }) }}
          <AppIcon name="arrow-right" :size="14" :stroke-width="2" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.switcher {
  flex: 1;
  min-width: 0;
}
.trigger {
  max-width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--radius);
  background: transparent;
  color: var(--text);
  text-align: left;
}
.trigger:hover,
.trigger[aria-expanded='true'] {
  background: var(--surface-subtle);
}
.title-line {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
}
.title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-weight: 600;
}
.chevron {
  flex: 0 0 auto;
  color: var(--muted);
  transition: transform 0.15s;
}
.trigger[aria-expanded='true'] .chevron {
  transform: rotate(180deg);
}
.meta {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--subtle);
}
.dropdown {
  position: absolute;
  left: 10px;
  right: 10px;
  top: calc(100% - 2px);
  display: flex;
  flex-direction: column;
  max-height: min(560px, calc(100vh - 120px));
}
.search {
  position: relative;
  padding: 10px 10px 6px;
}
.search-icon {
  position: absolute;
  left: 21px;
  top: 21px;
  color: var(--subtle);
  pointer-events: none;
}
.search .input {
  width: 100%;
  height: 38px;
  padding: 0 10px 0 34px;
  font-size: 13px;
}
.options {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 6px 6px;
}
.option {
  display: flex;
  padding: 8px 10px;
  border-radius: var(--radius);
  cursor: pointer;
  font-size: 14px;
}
.option.active {
  background: var(--surface-subtle);
}
.option.current {
  background: var(--accent-soft);
}
.option.current :deep(.title) {
  color: var(--accent-strong);
}
.nothing {
  margin: 16px 10px;
  font-size: 13px;
  color: var(--subtle);
  text-align: center;
}
.keys {
  flex: 1;
}
.see-all {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--accent-strong);
  font-size: 13px;
  font-weight: 500;
}
.see-all:hover {
  background: var(--surface-subtle);
}
</style>
