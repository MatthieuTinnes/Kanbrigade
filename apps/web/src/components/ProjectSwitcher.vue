<script setup lang="ts">
import { ref } from 'vue'
import AppIcon from './AppIcon.vue'
import { useProjectsStore } from '@/stores/projects'

defineProps<{ current: string }>()

const projects = useProjectsStore()
const open = ref(false)
</script>

<template>
  <div class="switcher" @keydown.esc="open = false">
    <button
      type="button"
      class="btn trigger"
      :aria-expanded="open"
      aria-haspopup="true"
      @click="open = !open"
    >
      {{ current }}
      <AppIcon name="chevron-down" :size="16" :stroke-width="2" />
    </button>
    <div v-if="open" class="menu card" @click="open = false">
      <RouterLink
        v-for="project in projects.projects"
        :key="project.id"
        :to="{ name: 'board', params: { projectId: project.id } }"
        :aria-current="project.id === current ? 'page' : undefined"
      >
        {{ project.name }}
        <span class="meta">{{ $t('common.tickets', project.ticketCount) }}</span>
      </RouterLink>
      <RouterLink :to="{ name: 'projects' }" class="manage">{{
        $t('projectSwitcher.manage')
      }}</RouterLink>
    </div>
  </div>
</template>

<style scoped>
.switcher {
  position: relative;
}
.trigger {
  font-weight: 600;
  font-size: 15px;
  padding: 0 12px;
}
.menu {
  position: absolute;
  z-index: 20;
  top: calc(100% + 6px);
  left: 0;
  min-width: 240px;
  padding: 6px;
  display: flex;
  flex-direction: column;
  box-shadow: 0 8px 24px var(--shadow);
}
.menu a {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  min-height: 40px;
  align-items: center;
  padding: 0 10px;
  border-radius: 6px;
  color: var(--text);
  text-decoration: none;
  font-weight: 500;
}
.menu a:hover,
.menu a[aria-current='page'] {
  background: var(--chip);
}
.meta {
  color: var(--subtle);
  font-size: 12px;
  font-weight: 400;
}
.menu .manage {
  border-top: 1px solid var(--border-soft);
  border-radius: 0 0 6px 6px;
  margin-top: 4px;
  color: var(--accent);
}
</style>
