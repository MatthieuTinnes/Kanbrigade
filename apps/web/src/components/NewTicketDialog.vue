<script setup lang="ts">
import { columnRole, DEFAULT_COLUMNS, type AgentRole, type ColumnId } from '@kanbrigade/shared'
import { ref, useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'
import { columnTitle, roleName } from '@/lib/labels'
import { useTicketsStore } from '@/stores/tickets'
import BaseDialog from './BaseDialog.vue'

/** `autoRoles`: steps whose agent starts when a ticket enters their column. */
const props = defineProps<{ projectId: string; autoRoles: AgentRole[] }>()
const emit = defineEmits<{ created: [id: number] }>()

const router = useRouter()
const tickets = useTicketsStore()
const dialog = useTemplateRef<InstanceType<typeof BaseDialog>>('dialog')
const title = ref('')
const body = ref('')
const status = ref<ColumnId>('backlog')
const error = ref<string>()
const saving = ref(false)

function open(column: ColumnId = 'backlog') {
  title.value = ''
  body.value = ''
  status.value = column
  error.value = undefined
  dialog.value?.open()
}

async function submit() {
  if (!title.value.trim()) return
  saving.value = true
  try {
    const ticket = await tickets.create(props.projectId, {
      title: title.value.trim(),
      body: body.value,
      status: status.value,
    })
    dialog.value?.close()
    emit('created', ticket.id)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    saving.value = false
  }
}

/** Carries on in the full-page form (attachments, full editor), keeping what was typed. */
function openFullPage() {
  tickets.draft = {
    projectId: props.projectId,
    title: title.value,
    body: body.value,
    status: status.value,
  }
  dialog.value?.close()
  void router.push({
    name: 'ticket-new',
    params: { projectId: props.projectId },
    query: { status: status.value },
  })
}

defineExpose({ open })
</script>

<template>
  <BaseDialog ref="dialog" :title="$t('newTicket.title')" :error="error" @submit="submit">
    <div class="field">
      <label for="nt-title">{{ $t('newTicket.titleLabel') }}</label>
      <input id="nt-title" v-model="title" class="input" required autofocus />
    </div>
    <div class="field">
      <label for="nt-body">{{ $t('newTicket.body') }}</label>
      <textarea id="nt-body" v-model="body" class="input" rows="6"></textarea>
    </div>
    <div class="field">
      <label for="nt-status">{{ $t('statusPill.column') }}</label>
      <select id="nt-status" v-model="status" class="input">
        <option v-for="column in DEFAULT_COLUMNS" :key="column.id" :value="column.id">
          {{ columnTitle(column.id) }}
        </option>
      </select>
      <span v-if="autoRoles.some((role) => role === columnRole(status))" class="hint">
        {{ $t('newTicket.autoStart', { role: roleName(columnRole(status)!) }) }}
      </span>
    </div>
    <template #actions>
      <button type="button" class="btn" @click="openFullPage">
        {{ $t('newTicket.fullPage') }}
      </button>
      <button type="submit" class="btn btn-primary" :disabled="saving || !title.trim()">
        {{ $t('newTicket.create') }}
      </button>
    </template>
  </BaseDialog>
</template>
