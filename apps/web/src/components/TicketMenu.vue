<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from 'vue'
import AppIcon from './AppIcon.vue'
import { useDismiss } from '@/composables/useDismiss'
import { t } from '@/i18n'

/** « ⋯ » menu of the ticket page header: the actions that should not sit next to the data. */
const emit = defineEmits<{ delete: [] }>()

const root = useTemplateRef<HTMLElement>('root')
const trigger = useTemplateRef<HTMLButtonElement>('trigger')
const menu = useTemplateRef<HTMLElement>('menu')
const open = ref(false)
/** Fixed position: the header must not cut the menu. */
const position = ref<Record<string, string>>({})

useDismiss(root, open)

function toggle() {
  if (open.value) return close()
  const rect = trigger.value!.getBoundingClientRect()
  position.value = {
    right: `${Math.max(8, window.innerWidth - rect.right)}px`,
    top: `${rect.bottom + 4}px`,
  }
  open.value = true
  void nextTick(() => items()[0]?.focus())
}

function close(refocus = false) {
  open.value = false
  if (refocus) trigger.value?.focus()
}

const items = () => [...(menu.value?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.stopPropagation()
    close(true)
    return
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const list = items()
  const index = list.indexOf(document.activeElement as HTMLElement)
  const step = event.key === 'ArrowDown' ? 1 : list.length - 1
  list[(index + step) % list.length]?.focus()
}

function askDelete() {
  close()
  emit('delete')
}
</script>

<template>
  <div ref="root" class="actions" @keydown="onKeydown">
    <button
      ref="trigger"
      type="button"
      class="btn trigger"
      :aria-label="t('ticket.moreActions')"
      :title="t('ticket.moreActions')"
      aria-haspopup="menu"
      :aria-expanded="open"
      @click.stop="toggle"
    >
      <AppIcon name="more" :size="18" :stroke-width="2.2" />
    </button>
    <div v-if="open" ref="menu" role="menu" class="popover menu" :style="position" @click.stop>
      <button type="button" role="menuitem" class="menu-item danger" @click="askDelete">
        <AppIcon name="trash" :size="16" />
        {{ t('ticket.delete') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.actions {
  display: contents;
}
.trigger {
  padding: 0 10px;
}
.menu {
  position: fixed;
  width: 230px;
  padding: 6px;
}
</style>
