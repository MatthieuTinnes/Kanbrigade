<script setup lang="ts">
import { PreviewType, type ProjectPreview } from '@kanbrigade/shared'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { previewTypeLabel } from '@/lib/labels'
import PreviewFilesFields from './PreviewFilesFields.vue'

/** How the tickets' app runs for a preview. Empty fields: the type's defaults, in grey. */
const model = defineModel<ProjectPreview>({ required: true })
defineProps<{ idPrefix: string }>()

const { t } = useI18n()

const placeholders = computed(() => {
  const type = model.value.type
  if (type === 'static') return { install: '', command: '' }
  return {
    install: t(`previewFields.defaults.${type}.install`),
    command: t(`previewFields.defaults.${type}.command`),
  }
})
const isStatic = computed(() => model.value.type === 'static')

/** The port field: empty means 0, "the one Kanbrigade gives or the server prints". */
const port = computed({
  get: () => (model.value.port ? String(model.value.port) : ''),
  set: (value: string) => {
    const number = Number.parseInt(value, 10)
    model.value.port = Number.isInteger(number) && number > 0 && number < 65536 ? number : 0
  },
})
</script>

<template>
  <div class="grid">
    <div class="field">
      <label :for="`${idPrefix}-preview-type`">{{ $t('previewFields.type') }}</label>
      <select :id="`${idPrefix}-preview-type`" v-model="model.type" class="input">
        <option v-for="type in PreviewType.options" :key="type" :value="type">
          {{ previewTypeLabel(type) }}
        </option>
      </select>
      <span v-if="model.type === 'auto'" class="hint">
        {{ $t('previewFields.autoHint') }}
      </span>
    </div>
    <div class="field">
      <label :for="`${idPrefix}-preview-root`">{{ $t('previewFields.root') }}</label>
      <input
        :id="`${idPrefix}-preview-root`"
        v-model="model.root"
        class="input mono"
        type="text"
        :placeholder="$t('previewFields.rootPlaceholder')"
      />
    </div>
    <template v-if="!isStatic">
      <div class="field wide">
        <label :for="`${idPrefix}-preview-install`">{{ $t('previewFields.install') }}</label>
        <input
          :id="`${idPrefix}-preview-install`"
          v-model="model.install"
          class="input mono"
          type="text"
          :placeholder="placeholders.install"
        />
      </div>
      <div class="field wide">
        <label :for="`${idPrefix}-preview-command`">{{ $t('previewFields.command') }}</label>
        <input
          :id="`${idPrefix}-preview-command`"
          v-model="model.command"
          class="input mono"
          type="text"
          :placeholder="placeholders.command"
        />
      </div>
      <div class="field">
        <label :for="`${idPrefix}-preview-port`">Port</label>
        <input
          :id="`${idPrefix}-preview-port`"
          v-model="port"
          class="input mono"
          type="text"
          inputmode="numeric"
          :placeholder="$t('previewFields.portPlaceholder')"
        />
      </div>
    </template>
    <p v-else class="hint wide">{{ $t('previewFields.static') }}</p>
    <PreviewFilesFields v-model="model.files" class="wide" :id-prefix="idPrefix" />
  </div>
</template>

<style scoped>
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 16px;
}
.wide {
  grid-column: 1 / -1;
}
.hint {
  margin: 0;
  font-size: 12px;
  color: var(--subtle);
}
</style>
