<script setup lang="ts">
import ChatPanel from '@/components/ChatPanel.vue'

defineProps<{ projectId: string }>()
</script>

<template>
  <div class="chat-page">
    <ChatPanel :project-id="projectId" variant="page" />
  </div>
</template>

<style scoped>
.chat-page {
  /* A fixed height, not a share of the content: the thread scrolls, the composer stays in view. */
  flex: none;
  display: flex;
  flex-direction: column;
  height: 100vh;
  min-height: 0;
}
/* Mobile : la navigation du bas reste visible. */
@media (max-width: 720px) {
  .chat-page {
    height: calc(100dvh - 64px - env(safe-area-inset-bottom));
  }
}
</style>
