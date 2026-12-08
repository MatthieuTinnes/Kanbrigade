<script setup lang="ts">
import type { Conversation } from '@kanbrigade/shared'
import { computed } from 'vue'
import ProjectBadge from './ProjectBadge.vue'
import { conversationMeta, conversationTitle } from '@/lib/conversations'
import { shortDate } from '@/lib/format'

/** Content of a conversation's line in the history: status, title, date, then what it holds. */
const props = defineProps<{
  conversation: Conversation
  /** Passage of a message found by the search, in place of the summary. */
  snippet?: string
  /** History of every project: the conversation's project starts the second line. */
  showProject?: boolean
}>()

const meta = computed(() => props.snippet ?? conversationMeta(props.conversation))
const linked = computed(() => props.conversation.linkedProjectIds.length)
</script>

<template>
  <span class="conversation-row">
    <span class="status-dot" :class="conversation.status" aria-hidden="true"></span>
    <span class="text">
      <span class="top">
        <span class="title">{{ conversationTitle(conversation) }}</span>
        <span class="time">{{ shortDate(conversation.updatedAt) }}</span>
      </span>
      <span class="bottom">
        <template v-if="showProject">
          <ProjectBadge :project-id="conversation.projectId" tag class="project" />
          <span v-if="linked" class="linked">+{{ linked }}</span>
          <span class="sep" aria-hidden="true">·</span>
        </template>
        <span class="meta" :class="snippet ? 'snippet' : conversation.status">{{ meta }}</span>
      </span>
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
.bottom {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  font-size: 12px;
}
.project {
  flex: 0 1 auto;
  max-width: 60%;
}
.linked,
.sep {
  flex: 0 0 auto;
  color: var(--subtle);
}
.meta {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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
