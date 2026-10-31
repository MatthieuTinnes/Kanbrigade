<script setup lang="ts">
import { FORGE_CLIS, type ForgeKind, type ForgeTokenStatus } from '@kanbrigade/shared'
import { computed, ref, useTemplateRef } from 'vue'
import { api } from '@/api/client'
import BaseDialog from './BaseDialog.vue'
import TerminalView from './TerminalView.vue'

/** Login of `gh` or `glab` to its forge: `auth login` in a terminal. */
const emit = defineEmits<{ checked: [tokens: ForgeTokenStatus[]] }>()

const dialog = useTemplateRef<InstanceType<typeof BaseDialog>>('dialog')
const forge = ref<ForgeKind>('github')
const host = ref('')
const session = ref<string>()
const result = ref<ForgeTokenStatus>()
const error = ref<string>()
const checking = ref(false)

const cli = computed(() => FORGE_CLIS[forge.value])

async function open(kind: ForgeKind, cliHost: string) {
  forge.value = kind
  host.value = cliHost
  session.value = undefined
  result.value = undefined
  error.value = undefined
  dialog.value?.open()
  try {
    session.value = (await api.loginForgeCli(kind)).session
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function verify() {
  checking.value = true
  error.value = undefined
  try {
    const tokens = await api.forgeTokens(true)
    result.value = tokens.find((t) => t.forge === forge.value)
    emit('checked', tokens)
    if (result.value?.cli === 'connected') close()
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
    :title="$t('login.forgeTitle', { command: cli.command, host })"
    :error="error"
    :width="860"
    @submit="verify"
  >
    <p class="hint">
      {{ $t('login.forgeHint') }}
    </p>
    <TerminalView v-if="session" :key="session" :path="`/ws/forges/${forge}/login`" class="term">
      <template #closed>{{ $t('login.ended') }}</template>
    </TerminalView>
    <p v-if="result" class="status" :class="{ bad: result.cli !== 'connected' }" role="status">
      {{
        result.cli === 'connected'
          ? $t('login.forgeConnected', { command: cli.command, host: result.cliHost })
          : $t('login.forgeNotConnected', { command: cli.command, host: result.cliHost })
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
