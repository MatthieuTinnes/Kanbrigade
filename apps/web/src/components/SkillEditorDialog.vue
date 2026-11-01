<script setup lang="ts">
import { SKILL_TEMPLATE, type SkillSourceType } from '@kanbrigade/shared'
import { ref, useTemplateRef } from 'vue'
import { api } from '@/api/client'
import { useSkillsStore } from '@/stores/skills'
import BaseDialog from './BaseDialog.vue'

/** Creates a skill, or edits the `SKILL.md` of one, in a text editor. */
const skills = useSkillsStore()
const dialog = useTemplateRef<InstanceType<typeof BaseDialog>>('dialog')
/** Skill being edited; `undefined` for a new one. */
const name = ref<string>()
const source = ref<SkillSourceType>()
const content = ref('')
const files = ref<string[]>([])
const error = ref<string>()
const busy = ref(false)

async function open(skill?: string) {
  name.value = skill
  error.value = undefined
  source.value = undefined
  files.value = []
  content.value = skill ? '' : SKILL_TEMPLATE
  dialog.value?.open()
  if (!skill) return
  busy.value = true
  try {
    const detail = await api.getSkill(skill)
    content.value = detail.content
    source.value = detail.source.type
    files.value = detail.files.filter((file) => file !== 'SKILL.md')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function save() {
  busy.value = true
  error.value = undefined
  try {
    if (name.value) await skills.edit(name.value, content.value)
    else await skills.create(content.value)
    dialog.value?.close()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

defineExpose({ open })
</script>

<template>
  <BaseDialog
    ref="dialog"
    :title="name ? $t('skills.editTitle', { name }) : $t('skills.createTitle')"
    :error="error"
    :width="760"
    @submit="save"
  >
    <p class="hint">{{ $t('skills.editorHint') }}</p>
    <p v-if="source === 'git'" class="warn" role="note">{{ $t('skills.gitBecomesLocal') }}</p>
    <textarea
      v-model="content"
      aria-label="SKILL.md"
      class="input mono"
      rows="20"
      spellcheck="false"
      :disabled="busy && !content"
    ></textarea>
    <p v-if="files.length" class="hint">
      {{ $t('skills.otherFiles', { files: files.join(', ') }) }}
    </p>
    <template #actions>
      <button type="submit" class="btn btn-primary" :disabled="busy" :aria-busy="busy">
        {{ name ? $t('common.save') : $t('skills.create') }}
      </button>
    </template>
  </BaseDialog>
</template>

<style scoped>
textarea {
  font-size: 13px;
  min-height: 320px;
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--subtle);
}
.warn {
  margin: 0;
  font-size: 13px;
  color: var(--warn-text);
}
</style>
