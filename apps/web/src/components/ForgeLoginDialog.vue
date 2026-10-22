<script setup lang="ts">
import { FORGE_CLIS, type ForgeKind, type ForgeTokenStatus } from '@kanbrigade/shared'
import { computed, ref, useTemplateRef } from 'vue'
import { api } from '@/api/client'
import BaseDialog from './BaseDialog.vue'
import TerminalView from './TerminalView.vue'

/** Connexion de `gh` ou `glab` à sa forge : `auth login` dans un terminal. */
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

/** Connecté : la fenêtre se ferme, et le terminal avec elle. */
function close() {
  dialog.value?.close()
  session.value = undefined
}

defineExpose({ open })
</script>

<template>
  <BaseDialog
    ref="dialog"
    :title="`Connexion de ${cli.command} à ${host}`"
    :error="error"
    :width="860"
    @submit="verify"
  >
    <p class="hint">
      Choisissez la connexion par navigateur (code à saisir sur la page ouverte) ou collez un jeton
      d’accès personnel, puis vérifiez la connexion. En HTTPS, acceptez d’authentifier git : les
      agents pourront pousser leurs branches. Les identifiants restent sur le serveur, dans le
      volume de données.
    </p>
    <TerminalView v-if="session" :key="session" :path="`/ws/forges/${forge}/login`" class="term">
      <template #closed>Connexion terminée : vérifiez qu’elle a réussi.</template>
    </TerminalView>
    <p v-if="result" class="status" :class="{ bad: result.cli !== 'connected' }" role="status">
      {{
        result.cli === 'connected'
          ? `${cli.command} est connecté à ${result.cliHost}`
          : `${cli.command} n’est pas connecté à ${result.cliHost}`
      }}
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
