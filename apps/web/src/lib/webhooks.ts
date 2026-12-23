import { TELEGRAM_API_URL, type NotificationWebhookType } from '@kanbrigade/shared'
import { t } from '@/i18n'

/** Names of the services, the same in every language. */
const SERVICES: Record<Exclude<NotificationWebhookType, 'custom'>, string> = {
  gotify: 'Gotify',
  ntfy: 'ntfy',
  discord: 'Discord',
  slack: 'Slack',
  teams: 'Microsoft Teams',
  telegram: 'Telegram',
}

/** Example of each service's address. */
export const WEBHOOK_URL_EXAMPLES: Record<NotificationWebhookType, string> = {
  gotify: 'https://gotify.example.com',
  ntfy: 'https://ntfy.sh/my-topic',
  discord: 'https://discord.com/api/webhooks/…',
  slack: 'https://hooks.slack.com/services/…',
  teams: 'https://….api.powerplatform.com/…',
  telegram: TELEGRAM_API_URL,
  custom: 'https://hooks.example.com/kanbrigade',
}

export const webhookServiceLabel = (type: NotificationWebhookType): string =>
  type === 'custom' ? t('webhooks.custom') : SERVICES[type]

export const webhookLabel = (webhook: { type: NotificationWebhookType; name: string }) =>
  webhook.name || webhookServiceLabel(webhook.type)
