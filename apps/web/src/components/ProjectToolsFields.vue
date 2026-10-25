<script setup lang="ts">
import { ANDROID_SDK_LICENSE_URL, DEV_TOOLS, type DevToolId } from '@kanbrigade/shared'
import { useDevToolsStore } from '@/stores/devTools'

/** Outils qu'un projet installe pour ses agents : mise et le SDK Android. */
const mise = defineModel<boolean>('mise', { required: true })
const android = defineModel<boolean>('android', { required: true })

const devTools = useDevToolsStore()

/** Installation en cours ou en échec d'un outil, pour un projet qui l'active. */
function toolState(id: DevToolId): string | undefined {
  const tool = devTools.tools[id]
  const { name } = DEV_TOOLS[id]
  if (tool?.status === 'installing') return `Installation de ${name} en cours…`
  if (tool?.status === 'error') return `Installation de ${name} impossible : ${tool.error}`
  return undefined
}
</script>

<template>
  <div class="tools">
    <label class="choice">
      <input v-model="mise" type="checkbox" />
      <span class="choice-text">
        <span class="choice-title">Versions d’outils avec mise</span>
        <span class="choice-desc">
          Node, Python, Java… aux versions que demande le dépôt (.nvmrc, .python-version,
          .tool-versions, mise.toml), installées avant les agents dev et review. mise s’installe sur
          le serveur au premier projet qui l’active.
        </span>
        <span v-if="mise && toolState('mise')" class="choice-desc" role="status">
          {{ toolState('mise') }}
        </span>
      </span>
    </label>
    <label class="choice">
      <input v-model="android" type="checkbox" />
      <span class="choice-text">
        <span class="choice-title">SDK Android</span>
        <span class="choice-desc">
          Command-line tools et JDK 17, pour construire et tester l’application avec Gradle (serveur
          Linux x64) ; Gradle télécharge les plateformes et build-tools du projet. Pas d’émulateur :
          les tests instrumentés ne tournent pas. En l’activant, vous acceptez les
          <a :href="ANDROID_SDK_LICENSE_URL" target="_blank" rel="noopener"
            >licences du SDK Android</a
          >.
        </span>
        <span v-if="android && toolState('android-sdk')" class="choice-desc" role="status">
          {{ toolState('android-sdk') }}
        </span>
      </span>
    </label>
  </div>
</template>

<style scoped>
.tools {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
</style>
