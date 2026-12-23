<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppSidebar from './components/AppSidebar.vue'
import ChatPanel from './components/ChatPanel.vue'
import MobileNav from './components/MobileNav.vue'
import { useIsMobile } from './composables/useIsMobile'
import { useServerEvents } from './composables/useServerEvents'
import { useTheme } from './composables/useTheme'
import { useAutomationsStore } from './stores/automations'
import { useChatStore } from './stores/chat'
import { useProjectsStore } from './stores/projects'
import { useQuestionsStore } from './stores/questions'
import { useRunsStore } from './stores/runs'
import { useSettingsStore } from './stores/settings'

const route = useRoute()
const router = useRouter()
const isMobile = useIsMobile()
useTheme()
const { connected } = useServerEvents()
const projects = useProjectsStore()
const questions = useQuestionsStore()
const runs = useRunsStore()
const automations = useAutomationsStore()
const chat = useChatStore()
const settings = useSettingsStore()

/** Project of the chat panel: the page's, else the last one opened. */
const chatProjectId = computed(() => {
  const id = route.params.projectId
  return typeof id === 'string' ? id : projects.defaultProjectId
})
const showChat = computed(
  () =>
    chat.panelOpen &&
    !isMobile.value &&
    !route.meta.bare &&
    route.name !== 'chat' &&
    !!chatProjectId.value,
)

/** "c" opens or closes the chat (its page on mobile), except while typing. */
function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'c' || event.ctrlKey || event.metaKey || event.altKey) return
  const target = event.target as HTMLElement | null
  if (target?.closest('input, textarea, select, [contenteditable], dialog')) return
  if (route.meta.bare || !chatProjectId.value) return
  event.preventDefault()
  if (isMobile.value) {
    void router.push({ name: 'chat', query: { project: chatProjectId.value } })
  } else {
    chat.panelOpen = !chat.panelOpen
  }
}

onMounted(() => {
  void projects.fetchAll()
  void questions.load()
  void runs.load()
  // The badges of the navigation count what the automations wait for.
  void automations.loadOpenExecutions().catch(() => undefined)
  // Every project's conversations: the navigation shows those that answer or wait for the user.
  void chat.ensureAll().catch(() => undefined)
  // The language of the settings replaces the fallback one as soon as it is known.
  void settings.ensure().catch(() => undefined)
  window.addEventListener('keydown', onKeydown)
})
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="shell" :class="{ mobile: isMobile }">
    <AppSidebar v-if="!isMobile && !route.meta.bare" />
    <div class="content">
      <p v-if="!connected" class="offline" role="status">
        {{ $t('app.offline') }}
      </p>
      <RouterView />
    </div>
    <aside v-if="showChat" class="chat-drawer">
      <ChatPanel :project-id="chatProjectId!" @close="chat.panelOpen = false" />
    </aside>
    <MobileNav v-if="isMobile && !route.meta.bare" />
  </div>
</template>

<style scoped>
.shell {
  min-height: 100vh;
  display: flex;
}
.shell.mobile {
  flex-direction: column;
}
.content {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.chat-drawer {
  flex: 0 0 min(420px, 38vw);
  position: sticky;
  top: 0;
  height: 100vh;
  border-left: 1px solid var(--border);
  box-shadow: -4px 0 16px var(--shadow);
}
.offline {
  margin: 0;
  padding: 6px 16px;
  background: var(--warn-soft);
  color: var(--warn-text);
  font-size: 13px;
  text-align: center;
}
</style>
