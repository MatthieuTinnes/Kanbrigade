<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import AppIcon, { type IconName } from './AppIcon.vue'
import { useProjectsStore } from '@/stores/projects'
import { useQuestionsStore } from '@/stores/questions'

const route = useRoute()
const projects = useProjectsStore()
const questions = useQuestionsStore()

const links = computed<{ to: object; label: string; icon: IconName; active: boolean }[]>(() => [
  {
    to: projects.defaultProjectId
      ? { name: 'board', params: { projectId: projects.defaultProjectId } }
      : { name: 'projects' },
    label: 'Tableau',
    icon: 'board',
    active: route.name === 'board' || route.name === 'ticket' || route.name === 'projects',
  },
  {
    to: { name: 'questions' },
    label: questions.count ? `Questions · ${questions.count}` : 'Questions',
    icon: 'question',
    active: route.name === 'questions',
  },
  {
    to: { name: 'runs' },
    label: 'Exécutions',
    icon: 'runs',
    active: route.name === 'runs' || route.name === 'run',
  },
  {
    to: { name: 'settings' },
    label: 'Réglages',
    icon: 'settings',
    active: route.name === 'settings',
  },
])
</script>

<template>
  <nav aria-label="Navigation" class="mobile-nav">
    <RouterLink
      v-for="link in links"
      :key="link.icon"
      :to="link.to"
      :aria-current="link.active ? 'page' : undefined"
      :class="{ active: link.active }"
    >
      <AppIcon :name="link.icon" />
      {{ link.label }}
    </RouterLink>
  </nav>
</template>

<style scoped>
.mobile-nav {
  position: sticky;
  bottom: 0;
  z-index: 10;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  padding: 6px 4px calc(6px + env(safe-area-inset-bottom));
  background: var(--surface);
  border-top: 1px solid var(--border);
}
.mobile-nav a {
  min-height: 52px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  color: var(--muted);
  font-size: 11px;
  font-weight: 500;
  text-decoration: none;
}
.mobile-nav a.active {
  color: var(--accent);
  font-weight: 600;
}
</style>
