<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import AppIcon from './AppIcon.vue'
import ProjectBadge from './ProjectBadge.vue'
import { useDismiss } from '@/composables/useDismiss'
import { t } from '@/i18n'
import { projectStyle } from '@/lib/project-color'
import { useProjectsStore } from '@/stores/projects'

/** Project of a new conversation, one pill in the composer opening a styled list. */
const props = defineProps<{ id: string; projectId: string }>()
const emit = defineEmits<{ 'update:projectId': [projectId: string] }>()

const projects = useProjectsStore()
const root = useTemplateRef<HTMLElement>('root')
const trigger = useTemplateRef<HTMLButtonElement>('trigger')
const list = useTemplateRef<HTMLElement>('list')
const open = ref(false)
const active = ref(0)

useDismiss(root, open)

const name = computed(() => projects.byId(props.projectId)?.name ?? props.projectId)
const tint = computed(() => projectStyle(projects.hue(props.projectId)))

function toggle() {
  if (open.value) return close()
  open.value = true
  active.value = Math.max(
    0,
    projects.projects.findIndex((p) => p.id === props.projectId),
  )
  void nextTick(() => list.value?.focus())
}

function close(refocus = false) {
  open.value = false
  if (refocus) trigger.value?.focus()
}

function choose(projectId: string) {
  if (projectId !== props.projectId) emit('update:projectId', projectId)
  close(true)
}

function onKeydown(event: KeyboardEvent) {
  if (!open.value) return
  if (event.key === 'Escape') {
    event.stopPropagation()
    close(true)
    return
  }
  const count = projects.projects.length
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && count) {
    event.preventDefault()
    active.value = (active.value + (event.key === 'ArrowDown' ? 1 : count - 1)) % count
    document.getElementById(`${props.id}-option-${active.value}`)?.scrollIntoView({
      block: 'nearest',
    })
  } else if (event.key === 'Enter' && count) {
    event.preventDefault()
    choose(projects.projects[active.value]!.id)
  } else if (event.key === 'Tab') {
    close()
  }
}
</script>

<template>
  <div ref="root" class="picker" @keydown="onKeydown">
    <button
      :id="id"
      ref="trigger"
      type="button"
      class="pill project-tint"
      :style="tint"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-label="t('chat.projectPicker', { project: name })"
      :title="t('chat.projectLabel')"
      @click="toggle"
    >
      <ProjectBadge :project-id="projectId" :size="22" />
      <span class="name">{{ name }}</span>
      <AppIcon name="chevron-down" :size="14" :stroke-width="2" />
    </button>

    <div v-if="open" class="popover dropdown">
      <div class="popover-section">{{ t('chat.projectLabel') }}</div>
      <div
        :id="`${id}-options`"
        ref="list"
        class="options"
        role="listbox"
        tabindex="0"
        :aria-label="t('chat.projectLabel')"
        :aria-activedescendant="projects.projects.length ? `${id}-option-${active}` : undefined"
      >
        <div
          v-for="(project, index) in projects.projects"
          :id="`${id}-option-${index}`"
          :key="project.id"
          role="option"
          class="menu-item"
          :class="{ active: index === active }"
          :aria-selected="project.id === projectId"
          @mousedown.prevent="choose(project.id)"
          @mousemove="active = index"
        >
          <ProjectBadge :project-id="project.id" :size="20" />
          <span class="option-label">{{ project.name }}</span>
          <span class="check">
            <AppIcon v-if="project.id === projectId" name="check" :size="16" :stroke-width="2.2" />
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.picker {
  position: relative;
  flex: 0 1 auto;
  min-width: 0;
}
.pill {
  max-width: 100%;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 8px 0 4px;
  border: 1px solid var(--project);
  border-radius: 999px;
  background: var(--project-soft);
  color: var(--project-text);
  font-size: 12px;
  font-weight: 600;
}
.pill > svg {
  flex: 0 0 auto;
}
.name {
  min-width: 0;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dropdown {
  position: absolute;
  left: 0;
  bottom: calc(100% + 8px);
  width: min(280px, calc(100vw - 32px));
  display: flex;
  flex-direction: column;
  max-height: min(400px, calc(100vh - 160px));
}
.options {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 6px 6px;
  outline: none;
}
.options .menu-item {
  cursor: pointer;
}
.option-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.check {
  flex: 0 0 auto;
  width: 16px;
  display: flex;
  color: var(--accent);
}
</style>
