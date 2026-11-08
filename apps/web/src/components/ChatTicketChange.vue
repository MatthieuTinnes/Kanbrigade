<script setup lang="ts">
import type { ChatEvent } from '@kanbrigade/shared'
import { computed, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import MarkdownView from './MarkdownView.vue'
import { columnColor } from '@/lib/conversations'
import { columnTitle } from '@/lib/labels'
import { lineDiff } from '@/lib/line-diff'
import { useChatStore } from '@/stores/chat'
import { useProjectsStore } from '@/stores/projects'

/** A ticket the chat agent created or changed: one line of its group, with « Annuler ». */
const props = defineProps<{ event: ChatEvent; projectId: string }>()

const chat = useChatStore()
const projects = useProjectsStore()
const open = ref(false)
const undoing = ref(false)
const error = ref<string>()

const action = computed(() => props.event.ticket!)
/** Project of the ticket: another project cited in the conversation, or its own. */
const ticketProjectId = computed(() => action.value.projectId ?? props.projectId)
const otherProject = computed(() =>
  ticketProjectId.value === props.projectId
    ? undefined
    : (projects.byId(ticketProjectId.value)?.name ?? ticketProjectId.value),
)
const PREFIX = { added: '+ ', removed: '− ', same: '  ' } as const

const before = computed(() => action.value.before)
const titleChanged = computed(() => before.value && before.value.title !== action.value.after.title)
const moved = computed(() => before.value && before.value.status !== action.value.after.status)
const diff = computed(() => {
  if (!before.value || before.value.body === action.value.after.body) return undefined
  return lineDiff(before.value.body, action.value.after.body) ?? []
})
const added = computed(() => diff.value?.filter((l) => l.kind === 'added').length ?? 0)
const removed = computed(() => diff.value?.filter((l) => l.kind === 'removed').length ?? 0)
const expandable = computed(() => !!diff.value || action.value.type === 'created')

/** A deleted ticket has no page any more. */
const linkable = computed(() => !(action.value.type === 'created' && action.value.undone))

async function undo() {
  undoing.value = true
  error.value = undefined
  try {
    await chat.undo(props.event.conversationId, props.event.id)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    undoing.value = false
  }
}
</script>

<template>
  <div class="change" :class="{ undone: action.undone }">
    <div class="line">
      <span class="chip" :class="action.type === 'created' ? 'chip-ok' : 'chip-info'">
        {{ action.type === 'created' ? $t('chatTicket.created') : $t('chatTicket.updated') }}
      </span>
      <span v-if="otherProject" class="chip chip-outline">{{ otherProject }}</span>
      <span class="mono number">#{{ action.ticketId }}</span>
      <RouterLink
        v-if="linkable"
        :to="{ name: 'ticket', params: { projectId: ticketProjectId, ticketId: action.ticketId } }"
        class="title"
      >
        {{ action.after.title }}
      </RouterLink>
      <span v-else class="title">{{ action.after.title }}</span>

      <span class="column">
        <template v-if="moved">
          {{ columnTitle(before!.status, projects.byId(ticketProjectId)?.workflow) }}
          <AppIcon name="arrow-right" :size="13" :stroke-width="2" />
        </template>
        <span
          class="status-dot"
          :style="{ background: columnColor(action.after.status) }"
          aria-hidden="true"
        ></span>
        {{ columnTitle(action.after.status, projects.byId(ticketProjectId)?.workflow) }}
      </span>

      <button
        v-if="expandable"
        type="button"
        class="ghost details"
        :aria-expanded="open"
        @click="open = !open"
      >
        <template v-if="diff">
          <span class="mono added">+{{ added }}</span>
          <span class="mono removed">−{{ removed }}</span>
        </template>
        <template v-else>{{ $t('chatTicket.showBody') }}</template>
        <AppIcon name="chevron-down" :size="14" :stroke-width="2" class="chevron" />
      </button>
      <span v-if="action.undone" class="chip chip-outline">{{ $t('chatTicket.undone') }}</span>
      <button
        v-else
        type="button"
        class="ghost"
        :disabled="undoing"
        :aria-label="$t('chatTicket.undoLabel', { id: action.ticketId })"
        @click="undo"
      >
        <AppIcon name="undo" :size="15" />
        {{ $t('chatTicket.undo') }}
      </button>
    </div>

    <p v-if="titleChanged" class="renamed">
      {{ $t('chatTicket.title') }} <s>{{ before!.title }}</s>
    </p>

    <div v-if="open" class="expanded">
      <pre
        v-if="diff?.length"
        class="diff mono"
      ><span v-for="(line, i) in diff" :key="i" :class="line.kind">{{ PREFIX[line.kind] }}{{ line.text }}</span></pre>
      <p v-else-if="diff" class="hint">{{ $t('chatTicket.tooLong') }}</p>
      <MarkdownView
        v-else
        :source="action.after.body || `_${$t('chatTicket.emptyBody')}_`"
        class="preview"
      />
    </div>
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.change {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 8px 6px 14px;
  border-top: 1px solid var(--border-soft);
}
.line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  min-height: 32px;
  min-width: 0;
}
.number {
  flex: 0 0 auto;
  font-size: 12px;
  color: var(--muted);
}
.title {
  flex: 1 1 160px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
  color: var(--text);
  text-decoration: none;
}
.title:hover {
  color: var(--accent-strong);
  text-decoration: underline;
}
.undone .title {
  text-decoration: line-through;
  color: var(--muted);
}
.column {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted);
}
.ghost {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 13px;
}
.ghost:hover:not(:disabled) {
  background: var(--surface-subtle);
  color: var(--text);
}
.chevron {
  transition: transform 0.15s;
}
.details[aria-expanded='true'] .chevron {
  transform: rotate(180deg);
}
.added {
  color: var(--ok-text);
}
.removed {
  color: var(--danger);
}
.renamed {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}
.expanded {
  margin: 2px 0 4px;
}
.diff {
  margin: 0;
  padding: 6px 0;
  max-height: 320px;
  overflow: auto;
  border-radius: 8px;
  background: var(--surface-subtle);
  font-size: 12px;
  line-height: 1.6;
}
.diff span {
  display: block;
  padding: 0 10px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.diff .added {
  background: var(--ok-soft);
  color: inherit;
}
.diff .removed {
  background: var(--danger-soft);
  color: inherit;
}
.diff .same {
  color: var(--muted);
}
.preview {
  max-height: 320px;
  overflow: auto;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--surface-subtle);
  font-size: 14px;
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--muted);
}
.error-text {
  margin: 0;
  font-size: 13px;
}
</style>
