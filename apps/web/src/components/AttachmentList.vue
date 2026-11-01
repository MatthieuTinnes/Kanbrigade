<script setup lang="ts">
import { ATTACHMENT_ACCEPT, type TicketAttachmentKind } from '@kanbrigade/shared'
import { ref, useId, useTemplateRef } from 'vue'
import { fileSize } from '@/lib/format'

/** An attachment as listed: already on the ticket, or waiting for the ticket to be created. */
export interface AttachmentItem {
  name: string
  kind: TicketAttachmentKind
  size: number
  url: string
}

defineProps<{ items: AttachmentItem[]; busy?: boolean; error?: string }>()
const emit = defineEmits<{ add: [files: File[]]; remove: [item: AttachmentItem] }>()

const dragging = ref(false)
const input = useTemplateRef<HTMLInputElement>('input')
const titleId = useId()

function onPick(event: Event) {
  const target = event.target as HTMLInputElement
  const files = [...(target.files ?? [])]
  if (files.length) emit('add', files)
  target.value = ''
}

function onDrop(event: DragEvent) {
  dragging.value = false
  const files = [...(event.dataTransfer?.files ?? [])]
  if (files.length) emit('add', files)
}
</script>

<template>
  <section
    :aria-labelledby="titleId"
    class="card attachments"
    :class="{ dragging }"
    @dragover.prevent="dragging = true"
    @dragleave.self="dragging = false"
    @drop.prevent="onDrop"
  >
    <div class="head">
      <h2 :id="titleId">{{ $t('attachments.title') }}</h2>
      <span v-if="items.length" class="count">{{ items.length }}</span>
      <span class="spacer"></span>
      <button
        type="button"
        class="btn btn-sm"
        :disabled="busy"
        :aria-busy="busy"
        @click="input?.click()"
      >
        {{ $t('attachments.add') }}
      </button>
      <input
        ref="input"
        type="file"
        multiple
        :accept="ATTACHMENT_ACCEPT"
        class="visually-hidden"
        tabindex="-1"
        :aria-label="$t('attachments.files')"
        @change="onPick"
      />
    </div>
    <ul v-if="items.length" class="list">
      <li v-for="item in items" :key="item.url" class="item">
        <a :href="item.url" target="_blank" rel="noopener" class="preview">
          <img v-if="item.kind === 'image'" :src="item.url" :alt="item.name" loading="lazy" />
          <span v-else class="file-icon mono" aria-hidden="true">
            {{ item.name.split('.').pop() }}
          </span>
        </a>
        <span class="meta">
          <a :href="item.url" target="_blank" rel="noopener" class="name mono">
            {{ item.name }}
          </a>
          <span class="size">{{ fileSize(item.size) }}</span>
        </span>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          :aria-label="$t('attachments.deleteName', { name: item.name })"
          @click="emit('remove', item)"
        >
          {{ $t('common.delete') }}
        </button>
      </li>
    </ul>
    <p class="hint">
      {{ busy ? $t('attachments.sending') : $t('attachments.drop') }} ·
      {{ $t('attachments.hint') }}
    </p>
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    <slot />
  </section>
</template>

<style scoped>
.attachments {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.attachments.dragging {
  border-color: var(--accent);
  border-style: dashed;
  background: var(--accent-soft);
}
.head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.head h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.count {
  font-size: 13px;
  color: var(--subtle);
}
.spacer {
  flex: 1;
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.item {
  display: flex;
  align-items: center;
  gap: 12px;
}
.preview {
  flex: 0 0 auto;
  width: 56px;
  height: 56px;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--surface-subtle);
  text-decoration: none;
}
.preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.file-icon {
  font-size: 11px;
  text-transform: uppercase;
  color: var(--muted);
}
.meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.name {
  font-size: 13px;
  overflow-wrap: anywhere;
}
.size,
.hint {
  font-size: 12px;
  color: var(--subtle);
}
.hint,
.error-text {
  margin: 0;
}
</style>
