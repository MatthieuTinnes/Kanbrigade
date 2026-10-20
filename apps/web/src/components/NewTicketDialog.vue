<script setup lang="ts">
import { DEFAULT_COLUMNS, type ColumnId } from '@kanbrigade/shared'
import { ref, useTemplateRef } from 'vue'
import { useTicketsStore } from '@/stores/tickets'

const props = defineProps<{ projectId: string; autoRun: boolean }>()
const emit = defineEmits<{ created: [id: number] }>()

const tickets = useTicketsStore()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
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
  dialog.value?.showModal()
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
  <dialog ref="dialog" class="dialog card" aria-labelledby="new-ticket-title">
    <form method="dialog" class="form" @submit.prevent="submit">
      <h2 id="new-ticket-title">Nouveau ticket</h2>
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
        <span v-if="autoRun && DEFAULT_COLUMNS.find((c) => c.id === status)?.role" class="hint">
          L’agent {{ status }} démarrera dès la création.
        </span>
      </div>
      <p v-if="error" class="error-text">{{ error }}</p>
      <div class="actions">
        <button type="button" class="btn" @click="dialog?.close()">Annuler</button>
        <button type="submit" class="btn btn-primary" :disabled="saving || !title.trim()">
          Créer le ticket
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.dialog {
  width: min(560px, calc(100vw - 32px));
  padding: 24px;
}
.dialog::backdrop {
  background: rgb(22 24 29 / 45%);
}
.form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
h2 {
  margin: 0;
  font-size: 18px;
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
