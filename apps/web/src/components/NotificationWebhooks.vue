<script setup lang="ts">
import type { NotificationWebhook } from '@kanbrigade/shared'
import { onMounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '@/api/client'
import { webhookLabel, webhookServiceLabel } from '@/lib/webhooks'
import ConfirmDialog from './ConfirmDialog.vue'
import WebhookDialog from './WebhookDialog.vue'

/** The services (Gotify, ntfy, Slack… or any other) that receive the user's notifications. */
const { t } = useI18n()
const webhooks = ref<NotificationWebhook[]>([])
const loaded = ref(false)
const editor = useTemplateRef<InstanceType<typeof WebhookDialog>>('editor')
const confirmDelete = useTemplateRef<InstanceType<typeof ConfirmDialog>>('confirmDelete')
const toDelete = ref<NotificationWebhook>()
const error = ref<string>()
/** Webhook being tested, then the result of each test. */
const testing = ref<string>()
const results = ref<Record<string, { ok: boolean; text: string }>>({})

async function load() {
  error.value = undefined
  results.value = {}
  try {
    webhooks.value = await api.webhooks()
    loaded.value = true
  } catch (e) {
    error.value = (e as Error).message
  }
}

onMounted(load)

async function test(id: string) {
  testing.value = id
  delete results.value[id]
  try {
    await api.testWebhook(id)
    results.value[id] = { ok: true, text: t('webhooks.testSent') }
  } catch (e) {
    results.value[id] = { ok: false, text: (e as Error).message }
  } finally {
    testing.value = undefined
  }
}

function askDelete(webhook: NotificationWebhook) {
  toDelete.value = webhook
  confirmDelete.value?.open()
}

async function remove() {
  if (!toDelete.value) return
  await api.removeWebhook(toDelete.value.id)
  await load()
}
</script>

<template>
  <div class="webhooks">
    <h3>{{ $t('webhooks.title') }}</h3>
    <p class="hint">{{ $t('webhooks.hint') }}</p>
    <ul v-if="webhooks.length" class="list">
      <li v-for="webhook in webhooks" :key="webhook.id" class="webhook">
        <div class="text">
          <span class="name">
            {{ webhookLabel(webhook) }}
            <span v-if="webhook.name" class="chip">{{ webhookServiceLabel(webhook.type) }}</span>
          </span>
          <span class="hint mono url">{{ webhook.chatId || webhook.url }}</span>
          <span
            v-if="results[webhook.id]"
            class="status"
            :class="{ bad: !results[webhook.id]!.ok }"
            :role="results[webhook.id]!.ok ? 'status' : 'alert'"
            >{{ results[webhook.id]!.text }}</span
          >
        </div>
        <div class="actions">
          <button
            type="button"
            class="btn btn-sm"
            :disabled="testing !== undefined"
            :aria-busy="testing === webhook.id"
            @click="test(webhook.id)"
          >
            {{ $t('webhooks.test') }}
          </button>
          <button type="button" class="btn btn-sm" @click="editor?.open(webhook)">
            {{ $t('common.edit') }}
          </button>
          <button type="button" class="btn btn-sm btn-ghost" @click="askDelete(webhook)">
            {{ $t('common.delete') }}
          </button>
        </div>
      </li>
    </ul>
    <p v-else-if="loaded" class="hint">{{ $t('webhooks.empty') }}</p>
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    <button type="button" class="btn btn-sm add" @click="editor?.open()">
      {{ $t('webhooks.add') }}
    </button>

    <!-- Outside the settings form: the dialogs hold their own forms. -->
    <Teleport to="body">
      <WebhookDialog ref="editor" @saved="load" />
      <ConfirmDialog
        ref="confirmDelete"
        :title="$t('webhooks.deleteTitle', { name: toDelete ? webhookLabel(toDelete) : '' })"
        :confirm-label="$t('common.delete')"
        :action="remove"
      >
        <p>{{ $t('webhooks.deleteBody') }}</p>
      </ConfirmDialog>
    </Teleport>
  </div>
</template>

<style scoped>
.webhooks {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
h3 {
  margin: 0;
  font-size: 15px;
}
.list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.webhook {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
}
.text {
  flex: 1 1 220px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.name {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-weight: 600;
}
.url {
  overflow-wrap: anywhere;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--subtle);
}
.status {
  font-size: 12px;
  color: var(--ok-text);
}
.status.bad {
  color: var(--danger);
}
.error-text {
  margin: 0;
}
.add {
  align-self: flex-start;
}
</style>
