<script setup lang="ts">
import { SECRET_MASK, type PreviewFile } from '@kanbrigade/shared'

/**
 * Files the preview writes in the ticket's worktree (`.env`…). Their content is a secret: the
 * server sends it back masked, and a masked content saved as is keeps the stored one.
 */
defineProps<{ idPrefix: string }>()
const files = defineModel<PreviewFile[]>({ required: true })

function add() {
  files.value = [...files.value, { path: '', content: '' }]
}

function remove(index: number) {
  files.value = files.value.filter((_, i) => i !== index)
}

function replace(index: number) {
  files.value = files.value.map((file, i) => (i === index ? { ...file, content: '' } : file))
}
</script>

<template>
  <fieldset class="files">
    <legend>{{ $t('previewFields.files') }}</legend>
    <p class="hint">{{ $t('previewFields.filesHint') }}</p>
    <div v-for="(file, index) in files" :key="index" class="file">
      <div class="row">
        <input
          :id="`${idPrefix}-preview-file-${index}`"
          v-model.trim="file.path"
          class="input mono"
          type="text"
          autocomplete="off"
          :aria-label="$t('previewFields.filePath')"
          :placeholder="$t('previewFields.filePathPlaceholder')"
          required
        />
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          :aria-label="$t('previewFields.removeFile', { path: file.path })"
          @click="remove(index)"
        >
          ×
        </button>
      </div>
      <div v-if="file.content === SECRET_MASK" class="masked">
        <span class="hint">{{ $t('previewFields.fileMasked') }}</span>
        <button type="button" class="btn btn-sm" @click="replace(index)">
          {{ $t('previewFields.replaceContent') }}
        </button>
      </div>
      <textarea
        v-else
        v-model="file.content"
        class="input mono"
        rows="5"
        spellcheck="false"
        autocomplete="off"
        :aria-label="$t('previewFields.fileContent', { path: file.path })"
        :placeholder="$t('previewFields.fileContentPlaceholder')"
      ></textarea>
    </div>
    <button :id="`${idPrefix}-preview-file-add`" type="button" class="btn btn-sm add" @click="add">
      {{ $t('previewFields.addFile') }}
    </button>
  </fieldset>
</template>

<style scoped>
.files {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.file {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.row,
.masked {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
}
.hint {
  margin: 0;
  font-size: 12px;
  color: var(--subtle);
}
.add {
  align-self: flex-start;
}
</style>
