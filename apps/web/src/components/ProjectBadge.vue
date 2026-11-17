<script setup lang="ts">
import { computed } from 'vue'
import { projectStyle } from '@/lib/project-color'
import { useProjectsStore } from '@/stores/projects'

/**
 * A project, recognisable at a glance across the conversations of every project: its initial on
 * its color, or (`tag`) a square of its color before its name.
 */
const props = withDefaults(defineProps<{ projectId: string; size?: number; tag?: boolean }>(), {
  size: 20,
  tag: false,
})

const projects = useProjectsStore()
const name = computed(() => projects.byId(props.projectId)?.name ?? props.projectId)
const style = computed(() => projectStyle(projects.hue(props.projectId)))
</script>

<template>
  <span v-if="tag" class="project-tag project-tint" :style="style">
    <span class="square" aria-hidden="true"></span>
    <span class="name">{{ name }}</span>
  </span>
  <span
    v-else
    class="project-badge project-tint"
    :style="{ ...style, '--size': `${size}px` }"
    aria-hidden="true"
    >{{ name.charAt(0) }}</span
  >
</template>

<style scoped>
.project-badge {
  flex: 0 0 var(--size);
  width: var(--size);
  height: var(--size);
  border-radius: calc(var(--size) / 4);
  background: var(--project-soft);
  color: var(--project-text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: calc(var(--size) * 0.5);
  font-weight: 700;
  line-height: 1;
  text-transform: uppercase;
}
.project-tag {
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--project-text);
  font-weight: 500;
}
.square {
  flex: 0 0 8px;
  height: 8px;
  border-radius: 2px;
  background: var(--project);
}
.name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
