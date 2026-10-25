<script setup lang="ts">
import { columnRole, DEFAULT_COLUMNS, type AgentRole, type ColumnId } from '@kanbrigade/shared'
import { ref, useTemplateRef } from 'vue'
import { useTicketsStore } from '@/stores/tickets'
import BaseDialog from './BaseDialog.vue'

/** `autoRoles` : étapes dont l'agent démarre à l'entrée dans leur colonne. */
const props = defineProps<{ projectId: string; autoRoles: AgentRole[] }>()
const emit = defineEmits<{ created: [id: number] }>()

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

defineExpose({ open })
</script>

<template>
  <BaseDialog ref="dialog" title="Nouveau ticket" :error="error" @submit="submit">
    <div class="field">
      <label for="nt-title">Titre</label>
      <input id="nt-title" v-model="title" class="input" required autofocus />
    </div>
    <div class="field">
      <label for="nt-body">Description (markdown)</label>
      <textarea id="nt-body" v-model="body" class="input" rows="6"></textarea>
    </div>
    <div class="field">
      <label for="nt-status">Colonne</label>
      <select id="nt-status" v-model="status" class="input">
        <option v-for="column in DEFAULT_COLUMNS" :key="column.id" :value="column.id">
          {{ column.title }}
        </option>
      </select>
      <span v-if="autoRoles.some((role) => role === columnRole(status))" class="hint">
        L’agent {{ status }} démarrera dès la création.
      </span>
    </div>
    <template #actions>
      <button type="submit" class="btn btn-primary" :disabled="saving || !title.trim()">
        Créer le ticket
      </button>
    </template>
  </BaseDialog>
</template>
