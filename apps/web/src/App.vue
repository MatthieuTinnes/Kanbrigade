<script setup lang="ts">
import { onMounted } from 'vue'
import { useRoute } from 'vue-router'
import AppSidebar from './components/AppSidebar.vue'
import MobileNav from './components/MobileNav.vue'
import { useIsMobile } from './composables/useIsMobile'
import { useServerEvents } from './composables/useServerEvents'
import { useTheme } from './composables/useTheme'
import { useProjectsStore } from './stores/projects'
import { useQuestionsStore } from './stores/questions'
import { useRunsStore } from './stores/runs'

const route = useRoute()
const isMobile = useIsMobile()
useTheme()
const { connected } = useServerEvents()
const projects = useProjectsStore()
const questions = useQuestionsStore()
const runs = useRunsStore()

onMounted(() => {
  void projects.fetchAll()
  void questions.load()
  void runs.load()
})
</script>

<template>
  <div class="shell" :class="{ mobile: isMobile }">
    <AppSidebar v-if="!isMobile && !route.meta.bare" />
    <div class="content">
      <p v-if="!connected" class="offline" role="status">
        Connexion au serveur perdue, reconnexion…
      </p>
      <RouterView />
    </div>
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
.offline {
  margin: 0;
  padding: 6px 16px;
  background: var(--warn-soft);
  color: var(--warn-text);
  font-size: 13px;
  text-align: center;
}
</style>
