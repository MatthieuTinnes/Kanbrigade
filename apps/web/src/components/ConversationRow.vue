<script setup lang="ts">
import type { Conversation } from '@kanbrigade/shared'
import { computed } from 'vue'
import { conversationMeta } from '@/lib/conversations'
import { shortDate } from '@/lib/format'

/** Content of a conversation's line in the history: status, title, date, then what it holds. */
const props = defineProps<{
  conversation: Conversation
  /** Passage of a message found by the search, in place of the summary. */
  snippet?: string
}>()

const meta = computed(() => props.snippet ?? conversationMeta(props.conversation))
</script>

<template>
  <span class="conversation-row">
    <span class="status-dot" :class="conversation.status" aria-hidden="true"></span>
    <span class="text">
      <span class="top">
        <span class="title">{{ conversation.title }}</span>
        <span class="time">{{ shortDate(conversation.updatedAt) }}</span>
      </span>
      <span class="meta" :class="snippet ? 'snippet' : conversation.status">{{ meta }}</span>
    </span>
  </span>
</template>

<style scoped>
.conversation-row {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.status-dot {
  margin-top: 7px;
}
.text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.top {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.time {
  flex: 0 0 auto;
  font-size: 12px;
  color: var(--subtle);
}
.meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--subtle);
}
.meta.running {
  color: var(--accent-strong);
}
.meta.waiting_input {
  color: var(--warn-text);
}
.meta.snippet {
  color: var(--muted);
}
</style>
