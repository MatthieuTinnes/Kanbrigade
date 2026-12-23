import { z } from 'zod'
import { McpKeyValue } from './mcp-server.js'
import { SECRET_MASK } from './settings.js'

/**
 * Services Kanbrigade can post the notifications to, each with its own message format; `custom`
 * is any other one, which gets the JSON body the user writes.
 */
export const NotificationWebhookType = z.enum([
  'gotify',
  'ntfy',
  'discord',
  'slack',
  'teams',
  'telegram',
  'custom',
])
export type NotificationWebhookType = z.infer<typeof NotificationWebhookType>

/** Address of the Telegram Bot API, the `url` of a telegram webhook unless the user hosts it. */
export const TELEGRAM_API_URL = 'https://api.telegram.org'

/** What the body of a custom webhook can use, as `{{name}}` in its texts. */
export const WEBHOOK_VARIABLES = ['title', 'message', 'url'] as const
export type WebhookVariable = (typeof WEBHOOK_VARIABLES)[number]

/** Body of a custom webhook that has none of its own. */
export const DEFAULT_WEBHOOK_BODY = `{
  "title": "{{title}}",
  "message": "{{message}}",
  "url": "{{url}}"
}`

/** What HTTP allows in a header: anything else would fail each time it is sent. */
const HEADER_NAME = /^[\w!#$%&'*+.^`|~-]+$/
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/

function isJsonObject(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null
  } catch {
    return false
  }
}

/** Host (and port), then path, of an http(s) address. */
const HTTP_URL = /^https?:\/\/([^/?#\s]+)([^?#\s]*)\S*$/i
/** `https://ntfy.sh/<topic>`: the topic ends the address. */
const NTFY_TOPIC = /\/[\w-]{1,64}\/?$/
/** `https://discord.com/api/webhooks/<id>/<token>`, whose token is a secret. */
const DISCORD_WEBHOOK = /\/webhooks\/\d+\/[^/]+\/?$/
/** `https://hooks.slack.com/services/<team>/<app>/<secret>`. */
const SLACK_WEBHOOK = /\/services\/[^/]+\/[^/]+\/[^/]+\/?$/
/** Office 365 connectors (`https://<tenant>.webhook.office.com/webhookb2/…`), retired in May 2026. */
const TEAMS_CONNECTOR = /\/(webhookb2|IncomingWebhook)\//i
/** `<bot id>:<secret>`, as BotFather gives it. */
const TELEGRAM_TOKEN = /^\d+:[\w-]+$/
/** Id of a chat (negative for a group), or name of a public channel. */
const TELEGRAM_CHAT = /^(-?\d+|@\w+)$/

/**
 * Webhook as the form sends it. When it is updated, a `token`, an `url` or a header sent back
 * masked keeps the stored one.
 */
export const NotificationWebhookBody = z
  .object({
    type: NotificationWebhookType,
    /** What the user recognizes it by; empty: the interface shows its service. */
    name: z.string().trim().max(120).default(''),
    /**
     * gotify: address of the server; ntfy: of the topic; discord, slack, teams: of the
     * channel's webhook; telegram: of the Bot API (`TELEGRAM_API_URL`); custom: any.
     */
    url: z.string().trim().max(2048),
    /**
     * gotify: token of the application; ntfy: access token of a protected topic; telegram: token
     * of the bot; the others: none.
     */
    token: z.string().trim().max(512).default(''),
    /** telegram: chat the bot writes to. */
    chatId: z.string().trim().max(64).default(''),
    /** custom: headers of the request, whose values are secrets. */
    headers: z.array(McpKeyValue).max(20).default([]),
    /** custom: JSON body, with the `WEBHOOK_VARIABLES`; empty: `DEFAULT_WEBHOOK_BODY`. */
    body: z.string().trim().max(10_000).default(''),
  })
  .superRefine((webhook, ctx) => {
    const issue = (path: 'url' | 'token' | 'chatId' | 'headers' | 'body', message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message })
    const [, host, pathname] = HTTP_URL.exec(webhook.url) ?? []
    // No credentials in the address: `fetch` refuses them, and the settings show it.
    if (!host || host.includes('@') || !z.url().safeParse(webhook.url).success) {
      return issue('url', 'httpUrlExpected')
    }
    if (webhook.type === 'ntfy' && !NTFY_TOPIC.test(pathname!)) issue('url', 'ntfyTopicExpected')
    if (webhook.type === 'discord' && !DISCORD_WEBHOOK.test(pathname!)) {
      issue('url', 'discordWebhookExpected')
    }
    // Masked, the address has lost its shape: the server puts the stored one back.
    const masked = webhook.url.includes(SECRET_MASK)
    if (webhook.type === 'slack' && !masked && !SLACK_WEBHOOK.test(pathname!)) {
      issue('url', 'slackWebhookExpected')
    }
    if (webhook.type === 'teams' && TEAMS_CONNECTOR.test(pathname!)) {
      issue('url', 'teamsConnectorRetired')
    }
    if (webhook.type === 'telegram') {
      if (webhook.token !== SECRET_MASK && !TELEGRAM_TOKEN.test(webhook.token)) {
        issue('token', 'telegramTokenExpected')
      }
      if (!TELEGRAM_CHAT.test(webhook.chatId)) issue('chatId', 'telegramChatExpected')
    }
    if (webhook.type === 'gotify' && !webhook.token) issue('token', 'gotifyTokenRequired')
    if (webhook.type !== 'custom') return
    const valid = webhook.headers.every(
      ({ name, value }) =>
        HEADER_NAME.test(name) && (value === SECRET_MASK || HEADER_VALUE.test(value)),
    )
    if (!valid) issue('headers', 'webhookHeaderInvalid')
    if (webhook.body && !isJsonObject(webhook.body)) issue('body', 'webhookBodyInvalid')
  })
export type NotificationWebhookBody = z.input<typeof NotificationWebhookBody>

/** Webhook that receives the user's notifications; its secrets are masked. */
export const NotificationWebhook = z.object({
  id: z.string(),
  type: NotificationWebhookType,
  name: z.string(),
  url: z.string(),
  token: z.string(),
  chatId: z.string(),
  headers: z.array(McpKeyValue),
  body: z.string(),
  createdAt: z.string(),
})
export type NotificationWebhook = z.infer<typeof NotificationWebhook>
