<script setup lang="ts">
import type { ChatEvent } from '@kanbrigade/shared'
import { computed, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import ChatTicketChange from './ChatTicketChange.vue'
import { useChatStore } from '@/stores/chat'

/** Tickets the agent created or changed in a row: one card, each change undone on its own. */
const props = defineProps<{ events: ChatEvent[]; projectId: string }>()

const chat = useChatStore()
const undoing = ref(false)
const error = ref<string>()

const standing = computed(() => props.events.filter((e) => e.ticket && !e.ticket.undone))

async function undoAll() {
  undoing.value = true
  error.value = undefined
  try {
    await chat.undoAll(
      props.events[0]!.conversationId,
      standing.value.map((e) => e.id),
    )
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    undoing.value = false
  }
}
</script>

<template>
  <section class="group" :aria-label="$t('chatThread.changes', events.length)">
    <header>
      <AppIcon name="board" :size="16" />
      <span class="count">{{ $t('chatThread.changes', events.length) }}</span>
      <button
        v-if="standing.length > 1"
        type="button"
        class="undo-all"
        :disabled="undoing"
        @click="undoAll"
      >
        {{ $t('chatThread.undoAll') }}
      </button>
    </header>
    <ChatTicketChange
      v-for="event in events"
      :key="event.id"
      :event="event"
      :project-id="projectId"
    />
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.group {
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
  overflow: hidden;
}
header {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 42px;
  padding: 0 8px 0 14px;
  background: var(--surface-muted);
  color: var(--muted);
}
.count {
  flex: 1;
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}
.undo-all {
  height: 30px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 13px;
}
.undo-all:hover:not(:disabled) {
  background: var(--surface-subtle);
  color: var(--text);
}
.error-text {
  margin: 0;
  padding: 8px 14px;
  font-size: 13px;
  border-top: 1px solid var(--border-soft);
}
</style>
