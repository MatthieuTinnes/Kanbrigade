<script setup lang="ts">
import { ref, useTemplateRef } from 'vue'
import BaseDialog from './BaseDialog.vue'

const props = defineProps<{
  title: string
  confirmLabel: string
  /** Action confirmée ; la modale se ferme quand elle réussit, affiche l'erreur sinon. */
  action: () => Promise<unknown>
}>()

const dialog = useTemplateRef<InstanceType<typeof BaseDialog>>('dialog')
const error = ref<string>()
const busy = ref(false)

function open() {
  error.value = undefined
  dialog.value?.open()
}

async function confirm() {
  busy.value = true
  error.value = undefined
  try {
    await props.action()
    dialog.value?.close()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

defineExpose({ open })
</script>

<template>
  <!-- alert : focus initial sur Annuler, Entrée ne supprime pas par mégarde. -->
  <BaseDialog ref="dialog" :title="title" :error="error" :width="480" alert @submit="confirm">
    <div class="body"><slot /></div>
    <template #actions>
      <button type="submit" class="btn btn-danger-solid" :disabled="busy" :aria-busy="busy">
        {{ confirmLabel }}
      </button>
    </template>
  </BaseDialog>
</template>

<style scoped>
.body {
  font-size: 14px;
  color: var(--muted);
}
.body :deep(p),
.body :deep(ul) {
  margin: 0 0 8px;
}
.body :deep(:last-child) {
  margin-bottom: 0;
}
.btn-danger-solid {
  border-color: transparent;
  background: var(--danger);
  color: var(--on-accent);
  font-weight: 600;
}
.btn-danger-solid:hover {
  background: var(--danger);
  color: var(--on-accent);
  filter: brightness(0.9);
}
</style>
