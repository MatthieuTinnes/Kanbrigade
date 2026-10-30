<script setup lang="ts">
import { ATTACHMENT_ACCEPT, type TicketAttachment } from '@kanbrigade/shared'
import { ref, useTemplateRef } from 'vue'
import { api } from '@/api/client'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { fileSize } from '@/lib/labels'
import { useTicketsStore } from '@/stores/tickets'

const props = defineProps<{
  projectId: string
  ticketId: number
  attachments: TicketAttachment[]
}>()

const tickets = useTicketsStore()
const error = ref<string>()
const busy = ref(false)
const dragging = ref(false)
const toDelete = ref<TicketAttachment>()
const input = useTemplateRef<HTMLInputElement>('input')
const confirmDelete = useTemplateRef<InstanceType<typeof ConfirmDialog>>('confirmDelete')

const url = (name: string) => api.attachmentUrl(props.projectId, props.ticketId, name)

async function add(files: File[]) {
  if (!files.length) return
  busy.value = true
  error.value = undefined
  try {
    await tickets.addAttachments(props.projectId, props.ticketId, files)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

function onPick(event: Event) {
  const target = event.target as HTMLInputElement
  void add([...(target.files ?? [])])
  target.value = ''
}

function onDrop(event: DragEvent) {
  dragging.value = false
  void add([...(event.dataTransfer?.files ?? [])])
}

function askDelete(attachment: TicketAttachment) {
  toDelete.value = attachment
  confirmDelete.value?.open()
}

async function remove() {
  if (toDelete.value) {
    await tickets.deleteAttachment(props.projectId, props.ticketId, toDelete.value.name)
  }
}
</script>

<template>
  <section
    aria-labelledby="att-title"
    class="card attachments"
    :class="{ dragging }"
    @dragover.prevent="dragging = true"
    @dragleave.self="dragging = false"
    @drop.prevent="onDrop"
  >
    <div class="head">
      <h2 id="att-title">Pièces jointes</h2>
      <span v-if="attachments.length" class="count">{{ attachments.length }}</span>
      <span class="spacer"></span>
      <button
        type="button"
        class="btn btn-sm"
        :disabled="busy"
        :aria-busy="busy"
        @click="input?.click()"
      >
        Ajouter un fichier
      </button>
      <input
        ref="input"
        type="file"
        multiple
        :accept="ATTACHMENT_ACCEPT"
        class="visually-hidden"
        tabindex="-1"
        aria-label="Fichiers à joindre"
        @change="onPick"
      />
    </div>
    <ul v-if="attachments.length" class="list">
      <li v-for="attachment in attachments" :key="attachment.name" class="item">
        <a :href="url(attachment.name)" target="_blank" rel="noopener" class="preview">
          <img
            v-if="attachment.kind === 'image'"
            :src="url(attachment.name)"
            :alt="attachment.name"
            loading="lazy"
          />
          <span v-else class="file-icon mono" aria-hidden="true">
            {{ attachment.name.split('.').pop() }}
          </span>
        </a>
        <span class="meta">
          <a :href="url(attachment.name)" target="_blank" rel="noopener" class="name mono">
            {{ attachment.name }}
          </a>
          <span class="size">{{ fileSize(attachment.size) }}</span>
        </span>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          :aria-label="`Supprimer ${attachment.name}`"
          @click="askDelete(attachment)"
        >
          Supprimer
        </button>
      </li>
    </ul>
    <p class="hint">
      {{ busy ? 'Envoi…' : 'Glissez des fichiers ici' }} · images (png, jpg, gif, webp) ou fichiers
      texte, 10 Mo maximum. Les agents les lisent avec le ticket.
    </p>
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>

    <ConfirmDialog
      ref="confirmDelete"
      :title="`Supprimer ${toDelete?.name ?? 'la pièce jointe'} ?`"
      confirm-label="Supprimer"
      :action="remove"
    >
      <p>Le fichier sera effacé ; les liens vers lui dans la description ne s’afficheront plus.</p>
    </ConfirmDialog>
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
