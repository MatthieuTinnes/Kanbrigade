<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import AppIcon, { type IconName } from './AppIcon.vue'
import { useProjectsStore } from '@/stores/projects'
import { useQuestionsStore } from '@/stores/questions'

const route = useRoute()
const projects = useProjectsStore()
const questions = useQuestionsStore()

const boardTarget = computed(() =>
  projects.defaultProjectId
    ? { name: 'board', params: { projectId: projects.defaultProjectId } }
    : { name: 'projects' },
)

const links = computed<
  { to: object; label: string; icon: IconName; active: boolean; badge?: number }[]
>(() => [
  {
    to: boardTarget.value,
    label: 'Tableau',
    icon: 'board',
    active: route.name === 'board' || route.name === 'ticket',
  },
  {
    to: { name: 'questions' },
    label: questions.count
      ? `Questions des agents, ${questions.count} en attente`
      : 'Questions des agents',
    icon: 'question',
    active: route.name === 'questions',
    badge: questions.count,
  },
  {
    to: { name: 'runs' },
    label: 'Exécutions',
    icon: 'runs',
    active: route.name === 'runs' || route.name === 'run',
  },
  { to: { name: 'projects' }, label: 'Projets', icon: 'folder', active: route.name === 'projects' },
  {
    to: { name: 'settings' },
    label: 'Réglages',
    icon: 'settings',
    active: route.name === 'settings',
  },
])
</script>

<template>
  <div class="rail">
    <nav aria-label="Navigation principale" class="rail-inner">
      <RouterLink :to="boardTarget" class="logo" aria-label="Kanbrigade">K</RouterLink>
      <RouterLink
        v-for="link in links"
        :key="link.icon"
        :to="link.to"
        :aria-label="link.label"
        :aria-current="link.active ? 'page' : undefined"
        :title="link.label"
        class="rail-link"
        :class="{ active: link.active }"
      >
        <AppIcon :name="link.icon" />
        <span v-if="link.badge" class="badge">{{ link.badge }}</span>
      </RouterLink>
    </nav>
  </div>
</template>

<style scoped>
.rail {
  flex: 0 0 64px;
  background: var(--rail);
}
.rail-inner {
  position: sticky;
  top: 0;
  padding: 16px 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}
.logo {
  width: 40px;
  height: 40px;
  margin-bottom: 12px;
  border-radius: 10px;
  background: var(--accent);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 18px;
  text-decoration: none;
}
.logo:hover {
  color: #fff;
}
.rail-link {
  position: relative;
  width: 44px;
  height: 44px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--rail-icon);
}
.rail-link:hover,
.rail-link.active {
  background: var(--rail-active);
  color: #fff;
}
.badge {
  position: absolute;
  top: 4px;
  right: 3px;
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  border-radius: 9px;
  background: var(--accent);
  color: #fff;
  font-size: 11px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
}
</style>
