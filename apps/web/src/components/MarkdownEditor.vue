<script setup lang="ts">
import { ref, useTemplateRef, watch } from 'vue'
import { t } from '@/i18n'
import MarkdownView from './MarkdownView.vue'

const props = defineProps<{ modelValue: string; status?: string; placeholder?: string }>()
const emit = defineEmits<{
  'update:modelValue': [value: string]
  save: [value: string]
  /** Files pasted or dropped in the source; the parent uploads them, then calls `insertAtCursor`. */
  attach: [files: File[]]
}>()

const editing = ref(false)
const draft = ref(props.modelValue)
const textarea = useTemplateRef<HTMLTextAreaElement>('textarea')
/** Cursor position when files were pasted or dropped, where their links go. */
let attachAt: number | undefined

watch(
  () => props.modelValue,
  (value) => {
    if (!editing.value) draft.value = value
  },
)

function startEditing() {
  draft.value = props.modelValue
  editing.value = true
  requestAnimationFrame(() => textarea.value?.focus())
}

function save() {
  editing.value = false
  if (draft.value !== props.modelValue) emit('save', draft.value)
}

function cancel() {
  editing.value = false
  draft.value = props.modelValue
}

function onPaste(event: ClipboardEvent) {
  const files = [...(event.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
  if (!files.length) return
  event.preventDefault()
  attach(files)
}

function onDrop(event: DragEvent) {
  const files = [...(event.dataTransfer?.files ?? [])]
  if (!files.length) return
  event.preventDefault()
  attach(files)
}

function attach(files: File[]) {
  attachAt = textarea.value?.selectionEnd
  emit('attach', files)
}

/** Inserts text where the files were pasted, or at the end once editing is over. */
function insertAtCursor(text: string) {
  if (!editing.value) {
    const body = props.modelValue.trimEnd()
    emit('save', body ? `${body}\n\n${text}` : text)
    return
  }
  const at = Math.min(attachAt ?? draft.value.length, draft.value.length)
  draft.value = draft.value.slice(0, at) + text + draft.value.slice(at)
  attachAt = at + text.length
  requestAnimationFrame(() => textarea.value?.setSelectionRange(attachAt!, attachAt!))
}

/** Text being typed, even when editing is not over yet. */
function currentValue() {
  return editing.value ? draft.value : props.modelValue
}

defineExpose({ insertAtCursor, currentValue })

/** Checks or unchecks the n-th `- [ ]` box of the markdown. */
function toggleTask(index: number) {
  let seen = -1
  const next = props.modelValue.replace(
    /^(\s*[-*+] \[)([ xX])(\])/gm,
    (match, open, mark, close) => {
      seen++
      return seen === index ? `${open}${mark === ' ' ? 'x' : ' '}${close}` : match
    },
  )
  if (next !== props.modelValue) emit('save', next)
}

/** Wraps the selection (bold, italic, code) or inserts a line prefix. */
function format(kind: 'heading' | 'bold' | 'italic' | 'task' | 'code') {
  if (!editing.value) startEditing()
  requestAnimationFrame(() => {
    const el = textarea.value
    if (!el) return
    const { selectionStart: start, selectionEnd: end, value } = el
    const selected = value.slice(start, end)
    const wrap: Record<string, [string, string]> = {
      bold: ['**', '**'],
      italic: ['*', '*'],
      code: ['`', '`'],
    }
    let insert: string
    if (kind in wrap) {
      const [before, after] = wrap[kind]!
      insert = `${before}${selected || t('editor.sampleText')}${after}`
    } else {
      const lineStart = value.lastIndexOf('\n', start - 1) + 1
      const prefix = kind === 'heading' ? '## ' : '- [ ] '
      draft.value = value.slice(0, lineStart) + prefix + value.slice(lineStart)
      return
    }
    draft.value = value.slice(0, start) + insert + value.slice(end)
  })
}
</script>

<template>
  <section :aria-label="$t('editor.description')" class="card editor">
    <div role="toolbar" :aria-label="$t('editor.formatting')" class="toolbar">
      <button
        type="button"
        :aria-label="$t('editor.heading')"
        class="tool strong"
        @click="format('heading')"
      >
        H
      </button>
      <button
        type="button"
        :aria-label="$t('editor.bold')"
        class="tool strong"
        @click="format('bold')"
      >
        B
      </button>
      <button
        type="button"
        :aria-label="$t('editor.italic')"
        class="tool italic"
        @click="format('italic')"
      >
        I
      </button>
      <button
        type="button"
        :aria-label="$t('editor.taskList')"
        class="tool"
        @click="format('task')"
      >
        <svg
          aria-hidden="true"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <rect x="3" y="5" width="4" height="4" rx="1" />
          <path d="M10 7h11M10 17h11" />
          <rect x="3" y="15" width="4" height="4" rx="1" />
        </svg>
      </button>
      <button
        type="button"
        :aria-label="$t('editor.code')"
        class="tool mono"
        @click="format('code')"
      >
        &lt;/&gt;
      </button>
      <span class="spacer"></span>
      <template v-if="editing">
        <button type="button" class="btn btn-sm btn-ghost" @click="cancel">
          {{ $t('common.cancel') }}
        </button>
        <button type="button" class="btn btn-sm btn-primary" @click="save">
          {{ $t('common.save') }}
        </button>
      </template>
      <template v-else>
        <span class="status">Markdown · {{ status ?? $t('editor.saved') }}</span>
        <button type="button" class="btn btn-sm" @click="startEditing">
          {{ $t('common.edit') }}
        </button>
      </template>
    </div>
    <label v-if="editing" for="ticket-body" class="visually-hidden">{{ $t('editor.body') }}</label>
    <textarea
      v-if="editing"
      id="ticket-body"
      ref="textarea"
      v-model="draft"
      class="source mono"
      rows="18"
      @keydown.ctrl.enter="save"
      @keydown.meta.enter="save"
      @keydown.esc="cancel"
      @paste="onPaste"
      @dragover.prevent
      @drop="onDrop"
    ></textarea>
    <div v-else class="preview" @dblclick="startEditing">
      <MarkdownView
        v-if="modelValue.trim()"
        :source="modelValue"
        interactive-tasks
        @toggle-task="toggleTask"
      />
      <p v-else class="placeholder">
        {{ placeholder ?? $t('editor.empty') }}
      </p>
    </div>
  </section>
</template>

<style scoped>
.editor {
  overflow: hidden;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--border-soft);
  background: var(--surface-muted);
}
.tool {
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.tool:hover {
  background: var(--chip);
}
.strong {
  font-weight: 700;
}
.italic {
  font-style: italic;
}
.mono {
  font-size: 13px;
}
.status {
  font-size: 12px;
  color: var(--subtle);
  padding-right: 6px;
}
.preview {
  padding: 20px 24px 24px;
}
.placeholder {
  margin: 0;
  color: var(--subtle);
}
.source {
  display: block;
  width: 100%;
  border: 0;
  padding: 20px 24px;
  font-size: 13px;
  line-height: 1.6;
  resize: vertical;
  outline: none;
}
</style>
