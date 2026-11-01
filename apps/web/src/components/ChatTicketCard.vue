<script setup lang="ts">
import type { ChatEvent } from '@kanbrigade/shared'
import { computed, ref } from 'vue'
import MarkdownView from './MarkdownView.vue'
import { columnTitle } from '@/lib/labels'
import { lineDiff } from '@/lib/line-diff'
import { useChatStore } from '@/stores/chat'
import { useProjectsStore } from '@/stores/projects'

const props = defineProps<{ event: ChatEvent; projectId: string }>()

const chat = useChatStore()
const open = ref(false)
const undoing = ref(false)
const error = ref<string>()

const action = computed(() => props.event.ticket!)
const projects = useProjectsStore()
/** Project of the ticket: another project cited in the conversation, or its own. */
const ticketProjectId = computed(() => action.value.projectId ?? props.projectId)
const otherProject = computed(() =>
  ticketProjectId.value === props.projectId
    ? undefined
    : (projects.byId(ticketProjectId.value)?.name ?? ticketProjectId.value),
)
const PREFIX = { added: '+ ', removed: '− ', same: '  ' } as const

const titleChanged = computed(
  () => action.value.before && action.value.before.title !== action.value.after.title,
)
const moved = computed(
  () => action.value.before && action.value.before.status !== action.value.after.status,
)
const diff = computed(() => {
  const before = action.value.before
  if (!before || before.body === action.value.after.body) return undefined
  return lineDiff(before.body, action.value.after.body) ?? []
})
const added = computed(() => diff.value?.filter((l) => l.kind === 'added').length ?? 0)
const removed = computed(() => diff.value?.filter((l) => l.kind === 'removed').length ?? 0)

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
  <article class="card ticket-action" :class="{ undone: action.undone }">
    <header>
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
      <span v-if="action.undone" class="chip chip-outline">{{ $t('chatTicket.undone') }}</span>
      <button
        v-else
        type="button"
        class="btn btn-sm btn-ghost undo"
        :disabled="undoing"
        @click="undo"
      >
        {{ $t('chatTicket.undo') }}
      </button>
    </header>

    <ul v-if="titleChanged || moved" class="changes">
      <li v-if="titleChanged">
        {{ $t('chatTicket.title') }} <s>{{ action.before!.title }}</s> → {{ action.after.title }}
      </li>
      <li v-if="moved">
        {{ $t('chatTicket.column') }} {{ columnTitle(action.before!.status) }} →
        {{ columnTitle(action.after.status) }}
      </li>
    </ul>
    <p v-else-if="action.type === 'created'" class="changes">
      {{ $t('chatTicket.in', { column: columnTitle(action.after.status) }) }}
    </p>

    <details
      v-if="diff || action.type === 'created'"
      class="body"
      @toggle="open = ($event.target as HTMLDetailsElement).open"
    >
      <summary>
        <template v-if="diff">
          {{ $t('chatTicket.bodyChanged') }}
          <span class="mono added">+{{ added }}</span>
          <span class="mono removed">−{{ removed }}</span>
        </template>
        <template v-else>{{ $t('chatTicket.showBody') }}</template>
      </summary>
      <template v-if="open">
        <pre
          v-if="diff?.length"
          class="diff mono"
        ><span v-for="(line, i) in diff" :key="i" :class="line.kind">{{ PREFIX[line.kind] }}{{ line.text }}</span></pre>
        <p v-else-if="diff" class="hint">
          {{ $t('chatTicket.tooLong') }}
        </p>
        <MarkdownView
          v-else
          :source="action.after.body || `_${$t('chatTicket.emptyBody')}_`"
          class="preview"
        />
      </template>
    </details>
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
  </article>
</template>

<style scoped>
.ticket-action {
  margin-left: 44px;
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  border-left: 3px solid var(--accent);
}
.ticket-action.undone {
  border-left-color: var(--border);
  opacity: 0.75;
}
header {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.number {
  flex: 0 0 auto;
  font-size: 12px;
  color: var(--muted);
}
.title {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  font-weight: 600;
  color: var(--text);
}
.undone .title {
  text-decoration: line-through;
}
.undo {
  flex: 0 0 auto;
}
.changes {
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 13px;
  color: var(--muted);
}
.body summary {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  font-size: 13px;
  color: var(--muted);
  cursor: pointer;
}
.added {
  color: var(--ok-text);
}
.removed {
  color: var(--danger);
}
.diff {
  margin: 4px 0 0;
  padding: 8px 0;
  max-height: 320px;
  overflow: auto;
  border-radius: 6px;
  background: var(--surface-subtle);
  font-size: 12px;
  line-height: 1.5;
}
.diff span {
  display: block;
  padding: 0 10px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.diff .added {
  background: var(--ok-soft);
}
.diff .removed {
  background: var(--danger-soft);
}
.diff .same {
  color: var(--muted);
}
.preview {
  max-height: 320px;
  overflow: auto;
  font-size: 14px;
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--muted);
}
</style>
