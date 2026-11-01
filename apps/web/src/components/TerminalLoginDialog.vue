<script setup lang="ts">
import { ref, shallowRef, useTemplateRef } from 'vue'
import type { TerminalLogin } from '@/lib/tools'
import BaseDialog from './BaseDialog.vue'
import TerminalView from './TerminalView.vue'

/** Login of a harness or a forge CLI: its login command in a terminal, then a check. */
const emit = defineEmits<{ connected: [] }>()

const dialog = useTemplateRef<InstanceType<typeof BaseDialog>>('dialog')
const login = shallowRef<TerminalLogin>()
const session = ref<string>()
const result = ref<{ ok: boolean; message: string }>()
const error = ref<string>()
const checking = ref(false)

async function open(target: TerminalLogin) {
  login.value = target
  session.value = undefined
  result.value = undefined
  error.value = undefined
  dialog.value?.open()
  try {
    session.value = await target.start()
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function verify() {
  if (!login.value) return
  checking.value = true
  error.value = undefined
  try {
    result.value = await login.value.verify()
    if (result.value.ok) {
      emit('connected')
      close()
    }
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    checking.value = false
  }
}

/** Connecté : la fenêtre se ferme, et le terminal avec elle. */
function close() {
  dialog.value?.close()
  session.value = undefined
}

defineExpose({ open })
</script>

<template>
  <BaseDialog ref="dialog" :title="login?.title ?? ''" :error="error" :width="860" @submit="verify">
    <p class="hint">{{ login?.hint }}</p>
    <TerminalView v-if="login && session" :key="session" :path="login.path" class="term">
      <template #closed>Connexion terminée : vérifiez qu’elle a réussi.</template>
    </TerminalView>
    <p v-if="result" class="status" :class="{ bad: !result.ok }" role="status">
      {{ result.message }}
    </p>
    <template #actions>
      <button type="submit" class="btn btn-primary" :disabled="checking">
        {{ checking ? 'Vérification…' : 'Vérifier la connexion' }}
      </button>
    </template>
  </BaseDialog>
</template>

<style scoped>
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--subtle);
}
.term :deep(.terminal) {
  height: 380px;
}
.status {
  margin: 0;
  font-size: 13px;
  color: var(--ok-text);
}
.status.bad {
  color: var(--danger);
}
</style>
