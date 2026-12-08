<script setup lang="ts">
import {
  CommitFormat,
  DEFAULT_GIT_LANGUAGE,
  GIT_LANGUAGE_SUGGESTIONS,
  type ProjectGitSettings,
} from '@kanbrigade/shared'
import { computed, onMounted } from 'vue'
import { currentLocale } from '@/i18n'
import { commitFormatLabel } from '@/lib/labels'
import { useSettingsStore } from '@/stores/settings'

/** Git identity and conventions of a project; an empty field takes the application's setting. */
const props = defineProps<{ idPrefix: string }>()
const git = defineModel<ProjectGitSettings>({ required: true })

const settings = useSettingsStore()

onMounted(() => void settings.ensure())

const app = computed(() => settings.settings?.git)

function set<K extends keyof ProjectGitSettings>(key: K, value: ProjectGitSettings[K]) {
  git.value = { ...git.value, [key]: value }
}

const id = (field: string) => `${props.idPrefix}-git-${field}`
</script>

<template>
  <div class="git-fields">
    <div class="field">
      <label :for="id('name')">{{ $t('projectGit.name') }}</label>
      <input
        :id="id('name')"
        class="input"
        type="text"
        autocomplete="off"
        :value="git.userName"
        :placeholder="app?.userName || $t('projectGit.serverConfig')"
        @change="set('userName', ($event.target as HTMLInputElement).value.trim())"
      />
    </div>
    <div class="field">
      <label :for="id('email')">{{ $t('projectGit.email') }}</label>
      <input
        :id="id('email')"
        class="input"
        type="email"
        autocomplete="off"
        :value="git.userEmail"
        :placeholder="app?.userEmail || $t('projectGit.serverConfig')"
        @change="set('userEmail', ($event.target as HTMLInputElement).value.trim())"
      />
    </div>
    <div class="field">
      <label :for="id('format')">{{ $t('projectGit.format') }}</label>
      <select
        :id="id('format')"
        class="input"
        :value="git.commitFormat"
        @change="
          set(
            'commitFormat',
            ($event.target as HTMLSelectElement).value as ProjectGitSettings['commitFormat'],
          )
        "
      >
        <option value="">
          {{ $t('projectForm.appSetting')
          }}{{ app ? ` · ${commitFormatLabel(app.commitFormat)}` : '' }}
        </option>
        <option v-for="value in CommitFormat.options" :key="value" :value="value">
          {{ commitFormatLabel(value) }}
        </option>
      </select>
    </div>
    <div class="field">
      <label :for="id('language')">{{ $t('projectGit.language') }}</label>
      <input
        :id="id('language')"
        class="input"
        type="text"
        autocomplete="off"
        :list="id('languages')"
        :value="git.language"
        :placeholder="app?.language || DEFAULT_GIT_LANGUAGE[currentLocale()]"
        @change="set('language', ($event.target as HTMLInputElement).value.trim())"
      />
      <datalist :id="id('languages')">
        <option
          v-for="language in GIT_LANGUAGE_SUGGESTIONS[currentLocale()]"
          :key="language"
          :value="language"
        />
      </datalist>
    </div>
  </div>
</template>

<style scoped>
.git-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 14px;
}
</style>
