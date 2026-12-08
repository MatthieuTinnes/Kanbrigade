<script setup lang="ts">
import type { Conversation } from '@kanbrigade/shared'
import { nextTick, ref, useTemplateRef } from 'vue'
import AppIcon from './AppIcon.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import { useDismiss } from '@/composables/useDismiss'
import { t } from '@/i18n'
import { conversationMarkdown, conversationTitle } from '@/lib/conversations'
import { useChatStore } from '@/stores/chat'

/** « ⋯ » menu of a conversation: rename, pin, copy as Markdown, delete. */
const props = defineProps<{ conversation: Conversation; small?: boolean }>()
const emit = defineEmits<{ rename: [] }>()

const chat = useChatStore()
const root = useTemplateRef<HTMLElement>('root')
const trigger = useTemplateRef<HTMLButtonElement>('trigger')
const menu = useTemplateRef<HTMLElement>('menu')
const confirmDelete = useTemplateRef<InstanceType<typeof ConfirmDialog>>('confirmDelete')
const open = ref(false)
const copied = ref(false)
const error = ref<string>()
/** Fixed position: the menu must not be cut by the scrolling history. */
const position = ref<Record<string, string>>({})

useDismiss(root, open)

const MENU_HEIGHT = 200

function toggle() {
  if (open.value) return close()
  const rect = trigger.value!.getBoundingClientRect()
  const right = `${Math.max(8, window.innerWidth - rect.right)}px`
  position.value =
    rect.bottom + MENU_HEIGHT > window.innerHeight
      ? { right, bottom: `${window.innerHeight - rect.top + 4}px` }
      : { right, top: `${rect.bottom + 4}px` }
  open.value = true
  error.value = undefined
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

function rename() {
  close()
  emit('rename')
}

async function togglePin() {
  close()
  try {
    await chat.setPinned(props.conversation.id, !props.conversation.pinned)
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function copy() {
  try {
    const id = props.conversation.id
    if (!chat.events[id]) await chat.loadEvents(id)
    await navigator.clipboard.writeText(conversationMarkdown(props.conversation, chat.events[id]!))
    copied.value = true
    setTimeout(() => {
      copied.value = false
      close()
    }, 900)
  } catch (e) {
    error.value = (e as Error).message
  }
}

function askDelete() {
  close()
  confirmDelete.value?.open()
}
</script>

<template>
  <div ref="root" class="actions" @keydown="onKeydown">
    <button
      ref="trigger"
      type="button"
      class="trigger"
      :class="{ small }"
      :aria-label="t('chat.actions.menu')"
      :title="t('chat.actions.menu')"
      aria-haspopup="menu"
      :aria-expanded="open"
      @click.stop="toggle"
    >
      <AppIcon name="more" :size="small ? 16 : 18" :stroke-width="2.2" />
    </button>
    <div v-if="open" ref="menu" role="menu" class="popover menu" :style="position" @click.stop>
      <button type="button" role="menuitem" class="menu-item" @click="rename">
        <AppIcon name="pencil" :size="16" />
        <span class="label">{{ t('chat.actions.rename') }}</span>
      </button>
      <button type="button" role="menuitem" class="menu-item" @click="togglePin">
        <AppIcon name="pin" :size="16" />
        <span class="label">{{
          conversation.pinned ? t('chat.actions.unpin') : t('chat.actions.pin')
        }}</span>
      </button>
      <button type="button" role="menuitem" class="menu-item" @click="copy">
        <AppIcon :name="copied ? 'check' : 'copy'" :size="16" />
        <span class="label">{{ copied ? t('chat.actions.copied') : t('chat.actions.copy') }}</span>
      </button>
      <div class="popover-divider" role="separator"></div>
      <button type="button" role="menuitem" class="menu-item danger" @click="askDelete">
        <AppIcon name="trash" :size="16" />
        <span class="label">{{ t('chat.actions.delete') }}</span>
      </button>
      <p v-if="error" class="error-text menu-error" role="alert">{{ error }}</p>
    </div>
    <p v-else-if="error" class="visually-hidden" role="alert">{{ error }}</p>

    <ConfirmDialog
      ref="confirmDelete"
      :title="t('chat.deleteTitle')"
      :confirm-label="t('chat.delete')"
      :action="() => chat.remove(conversation.id)"
    >
      <i18n-t keypath="chat.deleteBody" tag="p" scope="global">
        <template #title>
          <strong>{{ conversationTitle(conversation) }}</strong>
        </template>
      </i18n-t>
    </ConfirmDialog>
  </div>
</template>

<style scoped>
.actions {
  display: contents;
}
.trigger {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: var(--radius);
  background: transparent;
  color: var(--muted);
}
.trigger:hover,
.trigger[aria-expanded='true'] {
  background: var(--surface-subtle);
  color: var(--text);
}
.trigger.small {
  width: 30px;
  height: 30px;
  border: 1px solid var(--border);
  background: var(--surface);
}
.menu {
  position: fixed;
  width: 230px;
  padding: 6px;
}
.label {
  flex: 1;
}
.menu-error {
  margin: 6px 10px 4px;
  font-size: 13px;
}
</style>
