<script setup lang="ts">
import { useId, useTemplateRef } from 'vue'

withDefaults(
  defineProps<{
    title: string
    error?: string
    width?: number
    /** Destructive confirmation: alertdialog role and initial focus on Cancel. */
    alert?: boolean
  }>(),
  { error: undefined, width: 560 },
)
const emit = defineEmits<{ submit: [] }>()

const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const titleId = useId()

defineExpose({
  open: () => dialog.value?.showModal(),
  close: () => dialog.value?.close(),
})
</script>

<template>
  <dialog
    ref="dialog"
    class="dialog card"
    :role="alert ? 'alertdialog' : undefined"
    :aria-labelledby="titleId"
    :style="{ width: `min(${width}px, calc(100vw - 32px))` }"
  >
    <form class="form" @submit.prevent="emit('submit')">
      <h2 :id="titleId">{{ title }}</h2>
      <slot />
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      <div class="actions">
        <button type="button" class="btn" :autofocus="alert" @click="dialog?.close()">
          {{ $t('common.cancel') }}
        </button>
        <slot name="actions" />
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.dialog {
  padding: 24px;
}
.dialog::backdrop {
  background: var(--overlay);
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
