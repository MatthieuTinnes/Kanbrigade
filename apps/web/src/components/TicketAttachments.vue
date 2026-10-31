<script setup lang="ts">
import type { TicketAttachment } from '@kanbrigade/shared'
import { computed, ref, useTemplateRef } from 'vue'
import { api } from '@/api/client'
import AttachmentList, { type AttachmentItem } from '@/components/AttachmentList.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { useTicketsStore } from '@/stores/tickets'

const props = defineProps<{
  projectId: string
  ticketId: number
  attachments: TicketAttachment[]
}>()

const tickets = useTicketsStore()
const error = ref<string>()
const busy = ref(false)
const toDelete = ref<AttachmentItem>()
const confirmDelete = useTemplateRef<InstanceType<typeof ConfirmDialog>>('confirmDelete')

const items = computed<AttachmentItem[]>(() =>
  props.attachments.map((attachment) => ({
    ...attachment,
    url: api.attachmentUrl(props.projectId, props.ticketId, attachment.name),
  })),
)

async function add(files: File[]) {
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

function askDelete(item: AttachmentItem) {
  toDelete.value = item
  confirmDelete.value?.open()
}

async function remove() {
  if (toDelete.value) {
    await tickets.deleteAttachment(props.projectId, props.ticketId, toDelete.value.name)
  }
}
</script>

<template>
  <AttachmentList :items="items" :busy="busy" :error="error" @add="add" @remove="askDelete">
    <ConfirmDialog
      ref="confirmDelete"
      :title="
        $t('ticketAttachments.deleteTitle', {
          name: toDelete?.name ?? $t('ticketAttachments.theAttachment'),
        })
      "
      :confirm-label="$t('common.delete')"
      :action="remove"
    >
      <p>{{ $t('ticketAttachments.deleteBody') }}</p>
    </ConfirmDialog>
  </AttachmentList>
</template>
