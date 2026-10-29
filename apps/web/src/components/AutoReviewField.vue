<script setup lang="ts">
import type { AutoReview } from '@kanbrigade/shared'
import { computed, onMounted } from 'vue'
import { useSettingsStore } from '@/stores/settings'

/** Lancement automatique de la review d'un projet ; vide : le réglage de l'application. */
defineProps<{ id: string; disabled?: boolean }>()
const value = defineModel<AutoReview>({ required: true })

const settings = useSettingsStore()

onMounted(() => void settings.ensure())

const app = computed(() => {
  const current = settings.settings
  if (!current) return ''
  return current.autoReview ? ' · activée' : ' · désactivée'
})
</script>

<template>
  <div class="field" :class="{ disabled }">
    <label :for="id">Review automatique</label>
    <select :id="id" v-model="value" class="input" :disabled="disabled">
      <option value="">Réglage de l’application{{ app }}</option>
      <option value="on">Activée</option>
      <option value="off">Désactivée</option>
    </select>
    <span v-if="disabled" class="hint">
      Sans effet tant que le lancement automatique de l’agent est désactivé.
    </span>
    <span v-else class="hint">Sinon, le ticket attend en Review que vous lanciez l’agent.</span>
  </div>
</template>

<style scoped>
.field.disabled label {
  color: var(--subtle);
}
</style>
