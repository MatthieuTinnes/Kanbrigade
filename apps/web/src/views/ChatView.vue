<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import ChatPanel from '@/components/ChatPanel.vue'
import ConversationList from '@/components/ConversationList.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import { useChatStore } from '@/stores/chat'

const props = defineProps<{ projectId: string }>()

const route = useRoute()
const chat = useChatStore()
const isMobile = useIsMobile()
const panel = useTemplateRef<InstanceType<typeof ChatPanel>>('panel')

/**
 * Mobile: the list of conversations, then the conversation picked, one screen at a time. A ticket
 * to discuss (`?ticket=12`) opens the conversation directly.
 */
const showList = ref(!route.query.ticket)
watch(
  () => props.projectId,
  () => (showList.value = !route.query.ticket),
)

const selectedId = computed(() => panel.value?.conversation?.id)

function select(id: string) {
  panel.value?.selectConversation(id)
  showList.value = false
}

function create() {
  panel.value?.newConversation()
  showList.value = false
}

// The store may not know any conversation yet: the panel loads them.
void chat.ensure(props.projectId)
</script>

<template>
  <div class="chat-page" :class="{ mobile: isMobile }">
    <ConversationList
      v-show="!isMobile || showList"
      class="history"
      :project-id="projectId"
      :selected-id="selectedId"
      :mobile="isMobile"
      @select="select"
      @create="create"
    />
    <ChatPanel
      v-show="!isMobile || !showList"
      ref="panel"
      class="conversation"
      :project-id="projectId"
      variant="page"
      :show-back="isMobile"
      @back="showList = true"
    />
  </div>
</template>

<style scoped>
.chat-page {
  /* A fixed height, not a share of the content: the thread scrolls, the composer stays in view. */
  flex: none;
  display: flex;
  height: 100vh;
  min-height: 0;
}
.history {
  flex: 0 0 300px;
  /* Long titles are cut, they do not widen the column. */
  min-width: 0;
  border-right: 1px solid var(--border-soft);
}
.conversation {
  flex: 1;
  min-width: 0;
}
@media (max-width: 1000px) {
  .history {
    flex-basis: 260px;
  }
}
/* Mobile: one screen at a time, the bottom navigation stays visible. */
.chat-page.mobile {
  height: calc(100dvh - 64px - env(safe-area-inset-bottom));
}
.chat-page.mobile .history {
  flex: 1;
  border-right: 0;
}
</style>
