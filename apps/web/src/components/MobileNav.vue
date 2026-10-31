<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import AppIcon, { type IconName } from './AppIcon.vue'
import { useProjectsStore } from '@/stores/projects'
import { useQuestionsStore } from '@/stores/questions'

const route = useRoute()
const projects = useProjectsStore()
const questions = useQuestionsStore()

const links = computed<
  { to: object; label: string; title: string; icon: IconName; active: boolean; badge?: number }[]
>(() => {
  const name = route.name
  return [
    {
      to: projects.defaultProjectId
        ? { name: 'board', params: { projectId: projects.defaultProjectId } }
        : { name: 'projects' },
      label: 'Tableau',
      title: 'Tableau',
      icon: 'board',
      active: name === 'board' || name === 'ticket',
    },
    {
      to: projects.defaultProjectId
        ? { name: 'chat', params: { projectId: projects.defaultProjectId } }
        : { name: 'projects' },
      label: 'Discuter',
      title: 'Discussion avec l’agent',
      icon: 'chat',
      active: name === 'chat',
    },
    {
      to: { name: 'questions' },
      label: 'Questions',
      title: questions.count ? `Questions, ${questions.count} en attente` : 'Questions',
      icon: 'question',
      active: name === 'questions',
      badge: questions.count,
    },
    {
      to: { name: 'runs' },
      label: 'Exécutions',
      title: 'Exécutions',
      icon: 'runs',
      active: name === 'runs' || name === 'run',
    },
    {
      to: { name: 'projects' },
      label: 'Projets',
      title: 'Projets',
      icon: 'folder',
      active: name === 'projects' || name === 'project-new' || name === 'project-settings',
    },
    {
      to: { name: 'settings' },
      label: 'Réglages',
      title: 'Réglages',
      icon: 'gear',
      active: name === 'settings',
    },
  ]
})
</script>

<template>
  <nav aria-label="Navigation" class="mobile-nav">
    <RouterLink
      v-for="link in links"
      :key="link.icon"
      :to="link.to"
      :aria-current="link.active ? 'page' : undefined"
      :aria-label="link.title"
      :class="{ active: link.active }"
    >
      <AppIcon :name="link.icon" />
      <span v-if="link.badge" class="badge" aria-hidden="true">{{ link.badge }}</span>
      <span aria-hidden="true">{{ link.label }}</span>
    </RouterLink>
  </nav>
</template>

<style scoped>
.mobile-nav {
  position: sticky;
  bottom: 0;
  z-index: 10;
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  padding: 6px 4px calc(6px + env(safe-area-inset-bottom));
  background: var(--surface);
  border-top: 1px solid var(--border);
}
.mobile-nav a {
  position: relative;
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
.badge {
  position: absolute;
  top: 4px;
  left: calc(50% + 6px);
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  border-radius: 9px;
  background: var(--accent);
  color: var(--on-accent);
  font-size: 11px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
}
</style>
