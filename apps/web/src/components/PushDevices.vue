<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '@/components/AppIcon.vue'
import { dateTime } from '@/lib/format'
import { usePushStore } from '@/stores/push'

/** This browser's Web Push subscription and the other devices of the user. */
const push = usePushStore()
const { t } = useI18n()
const busy = ref(false)
const error = ref<string>()
const notice = ref<string>()

onMounted(() => {
  void push.load().catch((e: Error) => (error.value = e.message))
})

async function run(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = undefined
  notice.value = undefined
  try {
    await action()
  } catch (e) {
    error.value =
      (e as Error).message === 'no service worker'
        ? t('push.noServiceWorker')
        : (e as Error).message || t('push.failed')
  } finally {
    busy.value = false
  }
}

const enable = () => run(push.enable)
const disable = () => run(push.disable)
const remove = (id: string) => run(() => push.remove(id))
const test = () =>
  run(async () => {
    const sent = await push.test()
    notice.value = t('push.testSent', sent)
  })
</script>

<template>
  <div class="push">
    <p v-if="push.support === 'insecure'" class="warn">{{ $t('push.insecure') }}</p>
    <p v-else-if="push.support === 'unsupported'" class="warn">{{ $t('push.unsupported') }}</p>
    <template v-else>
      <div class="this-device">
        <AppIcon name="phone" :size="18" />
        <span class="state">
          {{ push.enabled ? $t('push.enabled') : $t('push.disabled') }}
        </span>
        <button
          v-if="push.enabled"
          type="button"
          class="btn btn-sm"
          :disabled="busy"
          @click="disable"
        >
          {{ $t('push.disable') }}
        </button>
        <button
          v-else
          type="button"
          class="btn btn-sm btn-primary"
          :disabled="busy || push.permission === 'denied'"
          @click="enable"
        >
          {{ $t('push.enable') }}
        </button>
      </div>
      <p v-if="push.permission === 'denied'" class="warn">{{ $t('push.denied') }}</p>
    </template>

    <ul v-if="push.devices.length" class="devices">
      <li v-for="device in push.devices" :key="device.id" class="device">
        <div class="device-text">
          <span class="device-name">
            {{ device.label || $t('push.unknownDevice') }}
            <span v-if="device.endpoint === push.endpoint" class="chip chip-info">{{
              $t('push.thisDevice')
            }}</span>
          </span>
          <span class="hint">{{ $t('push.since', { date: dateTime(device.createdAt) }) }}</span>
        </div>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          :disabled="busy"
          :aria-label="$t('push.remove', { name: device.label || $t('push.unknownDevice') })"
          :title="$t('push.remove', { name: device.label || $t('push.unknownDevice') })"
          @click="remove(device.id)"
        >
          <AppIcon name="trash" :size="16" />
        </button>
      </li>
    </ul>
    <p v-else class="hint">{{ $t('push.noDevice') }}</p>

    <div v-if="push.devices.length" class="actions">
      <button type="button" class="btn btn-sm" :disabled="busy" @click="test">
        {{ $t('push.test') }}
      </button>
      <span v-if="notice" class="ok-text" role="status">{{ notice }}</span>
    </div>
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    <p class="hint">{{ $t('push.hint') }}</p>
  </div>
</template>

<style scoped>
.push {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.this-device {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.state {
  flex: 1;
  font-weight: 600;
}
.devices {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.device {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
}
.device-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.device-name {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-weight: 600;
}
.actions {
  display: flex;
  align-items: center;
  gap: 12px;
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
.error-text {
  margin: 0;
}
</style>
