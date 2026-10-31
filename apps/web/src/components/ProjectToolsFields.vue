<script setup lang="ts">
import { ANDROID_SDK_LICENSE_URL, type DevToolId } from '@kanbrigade/shared'
import { t } from '@/i18n'
import { devToolName } from '@/lib/labels'
import { useDevToolsStore } from '@/stores/devTools'

/** Tools a project installs for its agents: mise and the Android SDK. */
const mise = defineModel<boolean>('mise', { required: true })
const android = defineModel<boolean>('android', { required: true })

const devTools = useDevToolsStore()

/** Installation of a tool running or failed, for a project that enables it. */
function toolState(id: DevToolId): string | undefined {
  const tool = devTools.tools[id]
  const name = devToolName(id)
  if (tool?.status === 'installing') return t('projectTools.installing', { name })
  if (tool?.status === 'error') return t('projectTools.failed', { name, error: tool.error })
  return undefined
}
</script>

<template>
  <div class="tools">
    <label class="choice">
      <input v-model="mise" type="checkbox" />
      <span class="choice-text">
        <span class="choice-title">{{ $t('projectTools.miseTitle') }}</span>
        <span class="choice-desc">
          {{ $t('projectTools.miseDesc') }}
        </span>
        <span v-if="mise && toolState('mise')" class="choice-desc" role="status">
          {{ toolState('mise') }}
        </span>
      </span>
    </label>
    <label class="choice">
      <input v-model="android" type="checkbox" />
      <span class="choice-text">
        <span class="choice-title">{{ $t('projectTools.androidTitle') }}</span>
        <i18n-t keypath="projectTools.androidDesc" tag="span" class="choice-desc" scope="global">
          <template #licenses>
            <a :href="ANDROID_SDK_LICENSE_URL" target="_blank" rel="noopener">{{
              $t('projectTools.androidLicenses')
            }}</a>
          </template>
        </i18n-t>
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
