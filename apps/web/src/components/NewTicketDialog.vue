<script setup lang="ts">
import { type ColumnId } from '@kanbrigade/shared'
import { computed, ref, useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'
import { useAutoColumns, useWorkflow } from '@/composables/useWorkflow'
import { columnTitle, roleName } from '@/lib/labels'
import { useTicketsStore } from '@/stores/tickets'
import BaseDialog from './BaseDialog.vue'

const props = defineProps<{ projectId: string }>()
const emit = defineEmits<{ created: [id: number] }>()

const router = useRouter()
const tickets = useTicketsStore()
const dialog = useTemplateRef<InstanceType<typeof BaseDialog>>('dialog')
const title = ref('')
const body = ref('')
const workflow = useWorkflow(() => props.projectId)
const autoColumns = useAutoColumns(() => props.projectId)
const status = ref<ColumnId>(workflow.value.entry)
const error = ref<string>()
const saving = ref(false)

/** Agent that will start by itself in the chosen column. */
const autoRole = computed(() => autoColumns.value.find((c) => c.id === status.value)?.agent)

function open(column: ColumnId = workflow.value.entry) {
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
        <option v-for="column in workflow.columns" :key="column.id" :value="column.id">
          {{ columnTitle(column.id, workflow) }}
        </option>
      </select>
      <span v-if="autoRole" class="hint">
        {{ $t('newTicket.autoStart', { role: roleName(autoRole) }) }}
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
