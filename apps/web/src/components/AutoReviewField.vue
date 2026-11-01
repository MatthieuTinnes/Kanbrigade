<script setup lang="ts">
import type { AutoReview } from '@kanbrigade/shared'
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSettingsStore } from '@/stores/settings'

/** Lancement automatique de la review d'un projet ; vide : le réglage de l'application. */
defineProps<{ id: string; disabled?: boolean }>()
const value = defineModel<AutoReview>({ required: true })

const settings = useSettingsStore()
const { t } = useI18n()

onMounted(() => void settings.ensure())

const app = computed(() => {
  const current = settings.settings
  if (!current) return ''
  return ` · ${current.autoReview ? t('autoReview.on') : t('autoReview.off')}`
})
</script>

<template>
  <div class="field" :class="{ disabled }">
    <label :for="id">{{ $t('autoReview.label') }}</label>
    <select :id="id" v-model="value" class="input" :disabled="disabled">
      <option value="">{{ $t('autoReview.app') }}{{ app }}</option>
      <option value="on">{{ $t('autoReview.onTitle') }}</option>
      <option value="off">{{ $t('autoReview.offTitle') }}</option>
    </select>
    <span v-if="disabled" class="hint">
      {{ $t('autoReview.noEffect') }}
    </span>
    <span v-else class="hint">{{ $t('autoReview.hint') }}</span>
  </div>
</template>

<style scoped>
.field.disabled label {
  color: var(--subtle);
}
</style>
