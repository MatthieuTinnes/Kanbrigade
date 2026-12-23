<script setup lang="ts">
import {
  DEFAULT_WEBHOOK_BODY,
  NotificationWebhookType,
  TELEGRAM_API_URL,
  WEBHOOK_VARIABLES,
  type NotificationWebhook,
  type NotificationWebhookBody,
} from '@kanbrigade/shared'
import { ref, useTemplateRef } from 'vue'
import { api } from '@/api/client'
import { WEBHOOK_URL_EXAMPLES, webhookServiceLabel } from '@/lib/webhooks'
import BaseDialog from './BaseDialog.vue'
import McpKeyValueFields from './McpKeyValueFields.vue'

/** Adds a notification webhook, or edits one: its masked secrets are sent back as they are. */
const emit = defineEmits<{ saved: [] }>()
const dialog = useTemplateRef<InstanceType<typeof BaseDialog>>('dialog')
/** Webhook being edited; `undefined` for a new one. */
const id = ref<string>()
const form = ref<Required<NotificationWebhookBody>>(empty())
const error = ref<string>()
const busy = ref(false)

function empty(): Required<NotificationWebhookBody> {
  const body = DEFAULT_WEBHOOK_BODY
  return { type: 'gotify', name: '', url: '', token: '', chatId: '', headers: [], body }
}

function open(webhook?: NotificationWebhook) {
  id.value = webhook?.id
  form.value = empty()
  if (webhook) {
    const { type, name, url, token, chatId, body } = webhook
    // Copied: the fields edit the headers in place.
    const headers = webhook.headers.map((header) => ({ ...header }))
    form.value = { type, name, url, token, chatId, headers, body: body || DEFAULT_WEBHOOK_BODY }
  }
  error.value = undefined
  dialog.value?.open()
}

/** Another service: neither the address nor the secrets still apply. */
function changeType(type: NotificationWebhookType) {
  const url = type === 'telegram' ? TELEGRAM_API_URL : ''
  form.value = { ...empty(), type, url, name: form.value.name }
}

/** As the body cites it. */
const variable = (name: string) => `{{${name}}}`

async function save() {
  if (busy.value) return
  busy.value = true
  error.value = undefined
  try {
    if (id.value) await api.updateWebhook(id.value, form.value)
    else await api.addWebhook(form.value)
    dialog.value?.close()
    emit('saved')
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
    :title="id ? $t('webhooks.editTitle') : $t('webhooks.addTitle')"
    :error="error"
    @submit="save"
  >
    <div class="grid">
      <div class="field">
        <label for="webhook-type">{{ $t('webhooks.service') }}</label>
        <select
          id="webhook-type"
          class="input"
          :value="form.type"
          @change="
            changeType(($event.target as HTMLSelectElement).value as NotificationWebhookType)
          "
        >
          <option v-for="type in NotificationWebhookType.options" :key="type" :value="type">
            {{ webhookServiceLabel(type) }}
          </option>
        </select>
      </div>
      <div class="field">
        <label for="webhook-name">{{ $t('webhooks.name') }}</label>
        <input
          id="webhook-name"
          v-model.trim="form.name"
          class="input"
          type="text"
          maxlength="120"
          autocomplete="off"
          :placeholder="webhookServiceLabel(form.type)"
        />
      </div>
    </div>
    <!-- Telegram: the same address for everyone. -->
    <div v-if="form.type !== 'telegram'" class="field">
      <label for="webhook-url">{{ $t(`webhooks.url.${form.type}`) }}</label>
      <!-- Not type="url": the browser would refuse or rewrite a masked address. -->
      <input
        id="webhook-url"
        v-model.trim="form.url"
        class="input mono"
        type="text"
        inputmode="url"
        autocomplete="off"
        required
        :placeholder="WEBHOOK_URL_EXAMPLES[form.type]"
      />
    </div>
    <div
      v-if="form.type === 'gotify' || form.type === 'ntfy' || form.type === 'telegram'"
      class="field"
    >
      <label for="webhook-token">{{ $t(`webhooks.token.${form.type}`) }}</label>
      <input
        id="webhook-token"
        v-model.trim="form.token"
        class="input"
        type="password"
        autocomplete="off"
        :required="form.type !== 'ntfy'"
      />
    </div>
    <div v-if="form.type === 'telegram'" class="field">
      <label for="webhook-chat">{{ $t('webhooks.chatId') }}</label>
      <input
        id="webhook-chat"
        v-model.trim="form.chatId"
        class="input mono"
        type="text"
        autocomplete="off"
        required
        placeholder="-1001234567890"
      />
    </div>
    <template v-if="form.type === 'custom'">
      <McpKeyValueFields
        v-model="form.headers"
        id-prefix="webhook-headers"
        :legend="$t('webhooks.headers')"
        name-placeholder="Authorization"
      />
      <div class="field">
        <label for="webhook-body">{{ $t('webhooks.body') }}</label>
        <textarea
          id="webhook-body"
          v-model="form.body"
          class="input mono"
          rows="6"
          spellcheck="false"
          aria-describedby="webhook-body-hint"
        ></textarea>
        <i18n-t id="webhook-body-hint" keypath="webhooks.bodyHint" tag="span" class="hint">
          <template v-for="name in WEBHOOK_VARIABLES" :key="name" #[name]>
            <code>{{ variable(name) }}</code>
          </template>
        </i18n-t>
      </div>
    </template>
    <p class="hint">{{ $t(`webhooks.help.${form.type}`) }}</p>

    <template #actions>
      <button type="submit" class="btn btn-primary" :disabled="busy" :aria-busy="busy">
        {{ id ? $t('common.save') : $t('webhooks.add') }}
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
textarea {
  font-size: 12px;
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--subtle);
}
</style>
