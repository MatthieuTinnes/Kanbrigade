<script setup lang="ts">
import { HARNESSES, type HarnessCheck, type HarnessId } from '@kanbrigade/shared'
import { computed, ref, useTemplateRef } from 'vue'
import { api } from '@/api/client'
import { useHarnessesStore } from '@/stores/harnesses'
import BaseDialog from './BaseDialog.vue'
import TerminalView from './TerminalView.vue'

/** Connexion d'un harnais à son fournisseur : sa commande de connexion dans un terminal. */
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
    :title="`Connexion de ${info.name}`"
    :error="error"
    :width="860"
    @submit="verify"
  >
    <p class="hint">
      {{ info.login }} Suivez les instructions du terminal (lien à ouvrir, code à saisir), puis
      vérifiez la connexion. Les identifiants restent sur le serveur, dans le volume de données.
    </p>
    <TerminalView v-if="session" :key="session" :path="`/ws/harnesses/${id}/login`" class="term">
      <template #closed>Connexion terminée : vérifiez qu’elle a réussi.</template>
    </TerminalView>
    <p v-if="result" class="status" :class="{ bad: !result.authenticated }" role="status">
      {{
        result.authenticated
          ? `Connecté · ${result.models.length} modèle${result.models.length > 1 ? 's' : ''} disponible${result.models.length > 1 ? 's' : ''}`
          : (result.error ?? 'Non connecté')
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
