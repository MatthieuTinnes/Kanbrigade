<script setup lang="ts">
import { mentionAt, type MentionQuery } from '@kanbrigade/shared'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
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
}

const MAX_SUGGESTIONS = 8
const normalize = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const suggestions = computed<Suggestion[]>(() => {
  const current = mention.value
  if (!current) return []
  const query = normalize(current.query)
  if (current.kind === '#') {
    return tickets
      .list(props.projectId)
      .filter((t) => !query || String(t.id).startsWith(query) || normalize(t.title).includes(query))
      .sort((a, b) => b.id - a.id)
      .slice(0, MAX_SUGGESTIONS)
      .map((t) => ({ insert: `#${t.id}`, detail: t.title }))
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

defineExpose({ focus })
</script>

<template>
  <div class="mention-field">
    <ul v-if="open" :id="`${id}-suggestions`" role="listbox" class="menu card">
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
      </li>
    </ul>
    <textarea
      :id="id"
      ref="field"
      v-model="text"
      class="input"
      rows="3"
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
  min-height: 72px;
  max-height: 240px;
  padding-right: 56px;
  resize: vertical;
}
.menu {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + 6px);
  z-index: 5;
  margin: 0;
  padding: 4px;
  list-style: none;
  box-shadow: 0 6px 20px var(--shadow);
}
.menu li {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-height: 36px;
  padding: 8px 10px;
  border-radius: 6px;
  cursor: pointer;
}
.menu li[aria-selected='true'] {
  background: var(--accent-soft);
}
.insert {
  flex: 0 0 auto;
  font-size: 12px;
  color: var(--accent-strong);
}
.detail {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
}
</style>
