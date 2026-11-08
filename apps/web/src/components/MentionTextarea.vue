<script setup lang="ts">
import { mentionAt, type ColumnId, type MentionQuery } from '@kanbrigade/shared'
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'
import { t } from '@/i18n'
import { columnColor, normalize } from '@/lib/conversations'
import { columnTitle } from '@/lib/labels'
import { useProjectsStore } from '@/stores/projects'
import { useTicketsStore } from '@/stores/tickets'

/**
 * Message field of the chat: `#` suggests the project's tickets, `@` the other projects.
 * Enter sends the message, or picks the suggestion when the list is open.
 */
const props = defineProps<{
  id: string
  projectId: string
  placeholder: string
  disabled?: boolean
}>()
const text = defineModel<string>({ required: true })
const emit = defineEmits<{ submit: [] }>()

const tickets = useTicketsStore()
const projects = useProjectsStore()
const field = useTemplateRef<HTMLTextAreaElement>('field')
const mention = ref<MentionQuery>()
const active = ref(0)

interface Suggestion {
  insert: string
  detail: string
  /** Column of a ticket. */
  status?: ColumnId
}

const MAX_SUGGESTIONS = 8
/** Height the field grows to before it scrolls. */
const MAX_HEIGHT = 240

const suggestions = computed<Suggestion[]>(() => {
  const current = mention.value
  if (!current) return []
  const query = normalize(current.query)
  if (current.kind === '#') {
    return tickets
      .list(props.projectId)
      .filter(
        (ticket) =>
          !query || String(ticket.id).startsWith(query) || normalize(ticket.title).includes(query),
      )
      .sort((a, b) => b.id - a.id)
      .slice(0, MAX_SUGGESTIONS)
      .map((ticket) => ({ insert: `#${ticket.id}`, detail: ticket.title, status: ticket.status }))
  }
  return projects.projects
    .filter((p) => p.id !== props.projectId)
    .filter((p) => !query || p.id.includes(query) || normalize(p.name).includes(query))
    .slice(0, MAX_SUGGESTIONS)
    .map((p) => ({ insert: `@${p.id}`, detail: p.name }))
})
const open = computed(() => suggestions.value.length > 0)

// A new query starts again at the first suggestion; moving in the list does not.
watch(
  () => mention.value && `${mention.value.kind}${mention.value.query}`,
  () => (active.value = 0),
)

/** The field grows with its text, up to MAX_HEIGHT. */
function fit() {
  const el = field.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
}

watch(text, () => void nextTick(fit))
onMounted(fit)

function update() {
  const el = field.value
  if (!el) return
  // The field's own value: the model only catches up on the next render.
  mention.value =
    el.selectionStart === el.selectionEnd ? mentionAt(el.value, el.selectionStart) : undefined
}

function pick(suggestion: Suggestion) {
  const current = mention.value
  const el = field.value
  if (!current || !el) return
  const before = `${el.value.slice(0, current.start)}${suggestion.insert} `
  text.value = before + el.value.slice(el.selectionStart).replace(/^ /, '')
  mention.value = undefined
  void nextTick(() => {
    el.focus()
    el.setSelectionRange(before.length, before.length)
  })
}

function onKeydown(event: KeyboardEvent) {
  if (open.value) {
    const count = suggestions.value.length
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      active.value = (active.value + (event.key === 'ArrowDown' ? 1 : count - 1)) % count
      return
    }
    if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
      event.preventDefault()
      pick(suggestions.value[active.value]!)
      return
    }
    if (event.key === 'Escape') {
      // Closes the list only, not the chat panel.
      event.preventDefault()
      event.stopPropagation()
      mention.value = undefined
      return
    }
  }
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    emit('submit')
  }
}

function onKeyup(event: KeyboardEvent) {
  if (open.value && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) return
  if (event.key === 'Escape') return
  update()
}

/** Focuses the field, with the caret at `position` (the end by default). */
function focus(position?: number) {
  const el = field.value
  if (!el) return
  el.focus()
  const at = position ?? text.value.length
  el.setSelectionRange(at, at)
}

/** Starts a mention at the caret (« + » button): opens the list of tickets or projects. */
function startMention(sign: '#' | '@') {
  const el = field.value
  if (!el) return
  const at = el.selectionStart
  const before = el.value.slice(0, at)
  const insert = `${before && !/\s$/.test(before) ? ' ' : ''}${sign}`
  text.value = before + insert + el.value.slice(el.selectionEnd)
  void nextTick(() => {
    el.focus()
    el.setSelectionRange(at + insert.length, at + insert.length)
    update()
  })
}

defineExpose({ focus, startMention })
</script>

<template>
  <div class="mention-field">
    <div v-if="open" class="popover menu">
      <div class="popover-section" aria-hidden="true">
        {{ mention?.kind === '#' ? t('chat.mentions.tickets') : t('chat.mentions.projects') }}
      </div>
      <ul :id="`${id}-suggestions`" role="listbox">
        <li
          v-for="(suggestion, index) in suggestions"
          :id="`${id}-suggestion-${index}`"
          :key="suggestion.insert"
          role="option"
          :aria-selected="index === active"
          @mousedown.prevent="pick(suggestion)"
          @mousemove="active = index"
        >
          <span class="mono insert">{{ suggestion.insert }}</span>
          <span class="detail">{{ suggestion.detail }}</span>
          <span v-if="suggestion.status" class="column">
            <span
              class="status-dot"
              :style="{ background: columnColor(suggestion.status) }"
              aria-hidden="true"
            ></span>
            {{ columnTitle(suggestion.status, projects.byId(projectId)?.workflow) }}
          </span>
        </li>
      </ul>
      <div class="popover-footer">
        <span><kbd>↵</kbd> / <kbd>⇥</kbd> {{ t('chat.mentions.insert') }}</span>
        <span><kbd>Esc</kbd> {{ t('chat.picker.close') }}</span>
      </div>
    </div>
    <textarea
      :id="id"
      ref="field"
      v-model="text"
      rows="2"
      role="combobox"
      aria-autocomplete="list"
      :aria-expanded="open"
      :aria-controls="open ? `${id}-suggestions` : undefined"
      :aria-activedescendant="open ? `${id}-suggestion-${active}` : undefined"
      :placeholder="placeholder"
      :disabled="disabled"
      @input="update"
      @click="update"
      @keydown="onKeydown"
      @keyup="onKeyup"
      @blur="mention = undefined"
    ></textarea>
  </div>
</template>

<style scoped>
.mention-field {
  position: relative;
}
textarea {
  display: block;
  width: 100%;
  min-height: 48px;
  max-height: 240px;
  padding: 14px 16px 6px;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 14px;
  line-height: 1.5;
  resize: none;
}
textarea:disabled {
  cursor: not-allowed;
}
.menu {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + 8px);
}
ul {
  margin: 0;
  padding: 0 6px 6px;
  list-style: none;
}
li {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 38px;
  padding: 6px 10px;
  border-radius: 6px;
  cursor: pointer;
}
li[aria-selected='true'] {
  background: var(--surface-subtle);
}
.insert {
  flex: 0 0 auto;
  min-width: 32px;
  font-size: 12px;
  color: var(--accent-strong);
}
.detail {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
}
.column {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted);
}
.column .status-dot {
  width: 7px;
  height: 7px;
}
</style>
