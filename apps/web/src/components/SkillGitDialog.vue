<script setup lang="ts">
import type { GitSkillScan } from '@kanbrigade/shared'
import { computed, ref, useTemplateRef } from 'vue'
import { useSkillsStore } from '@/stores/skills'
import BaseDialog from './BaseDialog.vue'

/** Import from a git repository: look for its skills, then import those picked. */
const skills = useSkillsStore()
const dialog = useTemplateRef<InstanceType<typeof BaseDialog>>('dialog')
const url = ref('')
const gitRef = ref('')
const path = ref('')
const scan = ref<GitSkillScan>()
/** Source the scan was made with: changing a field asks for a new scan. */
const scanned = ref('')
const picked = ref<string[]>([])
const error = ref<string>()
const busy = ref(false)

const source = computed(() => ({ url: url.value, ref: gitRef.value, path: path.value }))
const stale = computed(() => !scan.value || scanned.value !== JSON.stringify(source.value))

function open() {
  url.value = ''
  gitRef.value = ''
  path.value = ''
  scan.value = undefined
  picked.value = []
  error.value = undefined
  dialog.value?.open()
}

async function submit() {
  busy.value = true
  error.value = undefined
  try {
    if (stale.value) {
      const body = source.value
      scan.value = await skills.scanGit(body)
      scanned.value = JSON.stringify(body)
      const importable = scan.value.skills.filter((s) => !s.error && !s.exists)
      // A single skill is picked right away.
      picked.value = importable.length === 1 ? [importable[0]!.path] : []
    } else {
      await skills.importGit({ ...source.value, paths: picked.value })
      dialog.value?.close()
    }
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
    :title="$t('skills.gitTitle')"
    :error="error"
    :width="620"
    @submit="submit"
  >
    <div class="field">
      <label for="skill-git-url">{{ $t('skills.gitUrl') }}</label>
      <input
        id="skill-git-url"
        v-model.trim="url"
        class="input mono"
        type="text"
        required
        autocomplete="off"
        placeholder="https://github.com/anthropics/skills"
      />
    </div>
    <div class="grid">
      <div class="field">
        <label for="skill-git-ref">{{ $t('skills.gitRef') }}</label>
        <input
          id="skill-git-ref"
          v-model.trim="gitRef"
          class="input mono"
          type="text"
          autocomplete="off"
          :placeholder="$t('skills.gitRefPlaceholder')"
        />
      </div>
      <div class="field">
        <label for="skill-git-path">{{ $t('skills.gitPath') }}</label>
        <input
          id="skill-git-path"
          v-model.trim="path"
          class="input mono"
          type="text"
          autocomplete="off"
          placeholder="skills/pdf"
        />
      </div>
    </div>
    <p class="hint">{{ $t('skills.gitHint') }}</p>

    <fieldset v-if="scan && !stale" class="found">
      <legend>{{ $t('skills.found', scan.skills.length) }}</legend>
      <label
        v-for="skill in scan.skills"
        :key="skill.path"
        class="choice"
        :class="{ disabled: skill.error || skill.exists }"
      >
        <input
          v-model="picked"
          type="checkbox"
          :value="skill.path"
          :disabled="Boolean(skill.error || skill.exists)"
        />
        <span class="choice-text">
          <span class="choice-title">
            {{ skill.name }} <code class="path">{{ skill.path || '/' }}</code>
          </span>
          <span v-if="skill.error" class="choice-desc bad">{{ skill.error }}</span>
          <span v-else-if="skill.exists" class="choice-desc">{{ $t('skills.exists') }}</span>
          <span v-else class="choice-desc">{{ skill.description }}</span>
        </span>
      </label>
    </fieldset>

    <template #actions>
      <button
        type="submit"
        class="btn btn-primary"
        :disabled="busy || !url || (!stale && !picked.length)"
        :aria-busy="busy"
      >
        {{ stale ? $t('skills.scan') : $t('skills.importN', picked.length) }}
      </button>
    </template>
  </BaseDialog>
</template>

<style scoped>
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 14px;
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--subtle);
}
.found {
  max-height: 320px;
  overflow-y: auto;
}
.choice.disabled {
  cursor: default;
  opacity: 0.7;
}
.path {
  font-size: 12px;
  color: var(--subtle);
}
.bad {
  color: var(--danger);
}
</style>
