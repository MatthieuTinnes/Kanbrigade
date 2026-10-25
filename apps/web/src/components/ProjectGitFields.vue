<script setup lang="ts">
import {
  COMMIT_FORMAT_LABELS,
  DEFAULT_GIT_SETTINGS,
  GIT_LANGUAGE_SUGGESTIONS,
  type ProjectGitSettings,
} from '@kanbrigade/shared'
import { computed, onMounted } from 'vue'
import { useSettingsStore } from '@/stores/settings'

/** Identité et conventions git d'un projet ; un champ vide reprend le réglage de l'application. */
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
      <label :for="id('name')">Nom de l’auteur</label>
      <input
        :id="id('name')"
        class="input"
        type="text"
        autocomplete="off"
        :value="git.userName"
        :placeholder="app?.userName || 'configuration git du serveur'"
        @change="set('userName', ($event.target as HTMLInputElement).value.trim())"
      />
    </div>
    <div class="field">
      <label :for="id('email')">E-mail de l’auteur</label>
      <input
        :id="id('email')"
        class="input"
        type="email"
        autocomplete="off"
        :value="git.userEmail"
        :placeholder="app?.userEmail || 'configuration git du serveur'"
        @change="set('userEmail', ($event.target as HTMLInputElement).value.trim())"
      />
    </div>
    <div class="field">
      <label :for="id('format')">Format des commits</label>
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
          Réglage de l’application{{ app ? ` · ${COMMIT_FORMAT_LABELS[app.commitFormat]}` : '' }}
        </option>
        <option v-for="(label, value) in COMMIT_FORMAT_LABELS" :key="value" :value="value">
          {{ label }}
        </option>
      </select>
    </div>
    <div class="field">
      <label :for="id('language')">Langue des commits et des PR</label>
      <input
        :id="id('language')"
        class="input"
        type="text"
        autocomplete="off"
        :list="id('languages')"
        :value="git.language"
        :placeholder="app?.language || DEFAULT_GIT_SETTINGS.language"
        @change="set('language', ($event.target as HTMLInputElement).value.trim())"
      />
      <datalist :id="id('languages')">
        <option v-for="language in GIT_LANGUAGE_SUGGESTIONS" :key="language" :value="language" />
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
