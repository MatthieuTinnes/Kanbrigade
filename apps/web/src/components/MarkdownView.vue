<script setup lang="ts">
import { computed } from 'vue'
import { renderMarkdown } from '@/lib/markdown'

const props = withDefaults(defineProps<{ source: string; interactiveTasks?: boolean }>(), {
  interactiveTasks: false,
})
const emit = defineEmits<{ toggleTask: [index: number] }>()

const html = computed(() => {
  const rendered = renderMarkdown(props.source)
  return props.interactiveTasks ? rendered.replaceAll(' disabled=""', '') : rendered
})

function onClick(event: MouseEvent) {
  const target = event.target as HTMLElement
  if (
    !props.interactiveTasks ||
    !(target instanceof HTMLInputElement) ||
    target.type !== 'checkbox'
  ) {
    return
  }
  const boxes = [...(event.currentTarget as HTMLElement).querySelectorAll('input[type="checkbox"]')]
  emit('toggleTask', boxes.indexOf(target))
}
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -- HTML sanitized by DOMPurify -->
  <div class="markdown" @click="onClick" v-html="html"></div>
</template>
