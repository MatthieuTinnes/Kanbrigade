<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import AppIcon, { type IconName } from './AppIcon.vue'
import { useChatStore } from '@/stores/chat'
import { useProjectsStore } from '@/stores/projects'
import { useQuestionsStore } from '@/stores/questions'

const route = useRoute()
const projects = useProjectsStore()
const questions = useQuestionsStore()
const chat = useChatStore()
const { t } = useI18n()

const links = computed<
  { to: object; label: string; title: string; icon: IconName; active: boolean; badge?: number }[]
>(() => {
  const name = route.name
  return [
    {
      to: projects.defaultProjectId
        ? { name: 'board', params: { projectId: projects.defaultProjectId } }
        : { name: 'projects' },
      label: t('nav.board'),
      title: t('nav.board'),
      icon: 'board',
      active: name === 'board' || name === 'ticket',
    },
    {
      to: { name: 'chat' },
      label: t('nav.chat'),
      title: chat.waiting.length
        ? t('nav.chatWaiting', { n: chat.waiting.length })
        : t('nav.chatTitle'),
      icon: 'chat',
      active: name === 'chat',
      badge: chat.waiting.length,
    },
    {
      to: { name: 'questions' },
      label: t('nav.questions'),
      title: questions.count
        ? t('nav.questionsPending', { n: questions.count })
        : t('nav.questions'),
      icon: 'question',
      active: name === 'questions',
      badge: questions.count,
    },
    {
      to: { name: 'runs' },
      label: t('nav.runs'),
      title: t('nav.runs'),
      icon: 'runs',
      active: name === 'runs' || name === 'run',
    },
    {
      to: { name: 'projects' },
      label: t('nav.projects'),
      title: t('nav.projects'),
      icon: 'folder',
      // The automations of every project are reached from the projects on a phone.
      active: ['projects', 'project-new', 'project-settings', 'automations-overview'].includes(
        String(name),
      ),
    },
    {
      to: { name: 'settings' },
      label: t('nav.settings'),
      title: t('nav.settings'),
      icon: 'gear',
      // The system page is reached from the settings on a phone.
      active: name === 'settings' || name === 'system',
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
