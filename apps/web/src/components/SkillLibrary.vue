<script setup lang="ts">
import type { Skill } from '@kanbrigade/shared'
import { onMounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSkillsStore } from '@/stores/skills'
import ConfirmDialog from './ConfirmDialog.vue'
import SkillEditorDialog from './SkillEditorDialog.vue'
import SkillGitDialog from './SkillGitDialog.vue'

/** Library of agent skills: list, import (git, zip), create, edit, update and delete. */
const skills = useSkillsStore()
const { t } = useI18n()
const editor = useTemplateRef<InstanceType<typeof SkillEditorDialog>>('editor')
const gitDialog = useTemplateRef<InstanceType<typeof SkillGitDialog>>('gitDialog')
const confirmDelete = useTemplateRef<InstanceType<typeof ConfirmDialog>>('confirmDelete')
const zipInput = useTemplateRef<HTMLInputElement>('zipInput')
const toDelete = ref<string>()
const errors = ref<Record<string, string>>({})
const busy = ref<Record<string, boolean>>({})
const error = ref<string>()
const notice = ref<string>()
const importing = ref(false)

onMounted(() => {
  void skills.load().catch((e: Error) => (error.value = e.message))
})

function sourceLabel(skill: Skill): string {
  const { source } = skill
  if (source.type !== 'git') return t(`skills.source.${source.type}`)
  const details = [source.ref, source.path, source.commit.slice(0, 7)].filter(Boolean)
  return `${t('skills.source.git')} · ${source.url}${details.length ? ` · ${details.join(' · ')}` : ''}`
}

async function update(name: string) {
  delete errors.value[name]
  busy.value[name] = true
  try {
    await skills.update(name)
  } catch (e) {
    errors.value[name] = (e as Error).message
  } finally {
    busy.value[name] = false
  }
}

async function importZip(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  error.value = undefined
  notice.value = undefined
  importing.value = true
  try {
    const imported = await skills.importZip(file)
    notice.value = t('skills.imported', { names: imported.map((s) => s.name).join(', ') })
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    importing.value = false
  }
}

async function remove() {
  if (toDelete.value) await skills.destroy(toDelete.value)
}
</script>

<template>
  <div class="library">
    <div class="toolbar">
      <button type="button" class="btn btn-sm btn-primary" @click="editor?.open()">
        {{ $t('skills.create') }}
      </button>
      <button type="button" class="btn btn-sm" @click="gitDialog?.open()">
        {{ $t('skills.importGit') }}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        :disabled="importing"
        :aria-busy="importing"
        @click="zipInput?.click()"
      >
        {{ $t('skills.importZip') }}
      </button>
      <input ref="zipInput" type="file" accept=".zip,application/zip" hidden @change="importZip" />
    </div>
    <p v-if="error" class="status bad" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="status" role="status">{{ notice }}</p>

    <p v-if="skills.loaded && !skills.list.length" class="hint">{{ $t('skills.empty') }}</p>
    <div v-for="skill in skills.list" :key="skill.name" class="skill">
      <div class="skill-text">
        <span class="skill-name mono">{{ skill.name }}</span>
        <span class="description">{{ skill.description }}</span>
        <span class="hint source">{{ sourceLabel(skill) }}</span>
        <span v-if="errors[skill.name]" class="status bad" role="alert">{{
          errors[skill.name]
        }}</span>
      </div>
      <div class="skill-actions">
        <button
          v-if="skill.source.type === 'git'"
          type="button"
          class="btn btn-sm"
          :disabled="busy[skill.name]"
          :aria-busy="busy[skill.name]"
          @click="update(skill.name)"
        >
          {{ $t('skills.update') }}
        </button>
        <button type="button" class="btn btn-sm" @click="editor?.open(skill.name)">
          {{ $t('common.edit') }}
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          @click="((toDelete = skill.name), confirmDelete?.open())"
        >
          {{ $t('common.delete') }}
        </button>
      </div>
    </div>

    <!-- Outside the settings form: the dialogs hold their own forms. -->
    <Teleport to="body">
      <SkillEditorDialog ref="editor" />
      <SkillGitDialog ref="gitDialog" />
      <ConfirmDialog
        ref="confirmDelete"
        :title="$t('skills.deleteTitle', { name: toDelete ?? '' })"
        :confirm-label="$t('common.delete')"
        :action="remove"
      >
        <p>{{ $t('skills.deleteBody') }}</p>
      </ConfirmDialog>
    </Teleport>
  </div>
</template>

<style scoped>
.library {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.skill {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
}
.skill-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.skill-name {
  font-weight: 600;
}
.description {
  font-size: 14px;
  color: var(--muted);
}
.source {
  overflow-wrap: anywhere;
}
.skill-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
@media (max-width: 560px) {
  .skill {
    flex-wrap: wrap;
  }
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--subtle);
}
.status {
  margin: 0;
  font-size: 12px;
  color: var(--ok-text);
}
.status.bad {
  color: var(--danger);
}
</style>
