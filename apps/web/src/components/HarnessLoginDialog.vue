<script setup lang="ts">
import { HARNESSES, type HarnessCheck, type HarnessId } from '@kanbrigade/shared'
import { computed, ref, useTemplateRef } from 'vue'
import { api } from '@/api/client'
import { harnessLogin } from '@/lib/labels'
import { useHarnessesStore } from '@/stores/harnesses'
import BaseDialog from './BaseDialog.vue'
import TerminalView from './TerminalView.vue'

/** Login of a harness to its provider: its login command in a terminal. */
const emit = defineEmits<{ connected: [id: HarnessId] }>()

const harnesses = useHarnessesStore()
const dialog = useTemplateRef<InstanceType<typeof BaseDialog>>('dialog')
const id = ref<HarnessId>('claude')
const session = ref<string>()
const result = ref<HarnessCheck>()
const error = ref<string>()
const checking = ref(false)

const info = computed(() => HARNESSES[id.value])

async function open(harness: HarnessId) {
  id.value = harness
  session.value = undefined
  result.value = undefined
  error.value = undefined
  dialog.value?.open()
  try {
    session.value = (await api.loginHarness(harness)).session
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function verify() {
  checking.value = true
  error.value = undefined
  try {
    result.value = await harnesses.check(id.value, true)
    if (result.value.authenticated) {
      emit('connected', id.value)
      close()
    }
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    checking.value = false
  }
}

/** Connected: the dialog closes, and the terminal with it. */
function close() {
  dialog.value?.close()
  session.value = undefined
}

defineExpose({ open })
</script>

<template>
  <BaseDialog
    ref="dialog"
    :title="$t('login.harnessTitle', { name: info.name })"
    :error="error"
    :width="860"
    @submit="verify"
  >
    <p class="hint">{{ harnessLogin(id) }} {{ $t('login.harnessHint') }}</p>
    <TerminalView v-if="session" :key="session" :path="`/ws/harnesses/${id}/login`" class="term">
      <template #closed>{{ $t('login.ended') }}</template>
    </TerminalView>
    <p v-if="result" class="status" :class="{ bad: !result.authenticated }" role="status">
      {{
        result.authenticated
          ? `${$t('login.connected')} · ${$t('login.models', result.models.length)}`
          : (result.error ?? $t('login.notConnected'))
      }}
    </p>
    <template #actions>
      <button type="submit" class="btn btn-primary" :disabled="checking">
        {{ checking ? $t('login.checking') : $t('login.check') }}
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
