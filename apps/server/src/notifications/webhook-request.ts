import {
  DEFAULT_WEBHOOK_BODY,
  WEBHOOK_VARIABLES,
  type McpKeyValue,
  type NotificationWebhookType,
  type PushMessage,
  type WebhookVariable,
} from '@kanbrigade/shared'

export interface WebhookTarget {
  type: NotificationWebhookType
  url: string
  token: string
  /** telegram only. */
  chatId?: string
  /** custom only, like `body`. */
  headers?: McpKeyValue[]
  body?: string
}

export interface WebhookRequest {
  url: string
  headers: Record<string, string>
  /** Sent as JSON. */
  body: unknown
}

/** ntfy turns a message over 4096 bytes into an attachment: 1000 characters always fit. */
const MAX_BODY = 1000
/** Longest title of a Discord embed. */
const MAX_TITLE = 256

/** Cut by characters, not UTF-16 units: an emoji is never split. */
function truncate(text: string, max: number): string {
  const chars = [...text]
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text
}

/** Address of the interface's page a message opens, if the server's own is known. */
function pageUrl(publicUrl: string, path: string): string | undefined {
  const base = publicUrl.trim().replace(/\/+$/, '')
  return /^https?:\/\//.test(base) && URL.canParse(base) ? base + path : undefined
}

/**
 * Replaces the `{{variables}}` in the texts of a parsed JSON body: whatever a message holds
 * (quotes, line breaks), the body stays valid JSON of the same shape.
 */
function fill(value: unknown, variables: Record<WebhookVariable, string>): unknown {
  if (typeof value === 'string') {
    return value.replace(/\{\{\s*(\w+)\s*\}\}/g, (token, name: string) =>
      (WEBHOOK_VARIABLES as readonly string[]).includes(name)
        ? variables[name as WebhookVariable]
        : token,
    )
  }
  if (Array.isArray(value)) return value.map((item) => fill(item, variables))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, fill(v, variables)]))
}

/** Neither Slack nor Telegram may read a tag, a link or a mention in what an agent writes. */
const escapeMarkup = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The POST request, with its JSON body, that gives a message to a service. */
export function webhookRequest(
  target: WebhookTarget,
  message: PushMessage,
  publicUrl: string,
): WebhookRequest {
  const link = pageUrl(publicUrl, message.url)
  const title = truncate(message.title, MAX_TITLE)
  const text = truncate(message.body, MAX_BODY)
  const url = new URL(target.url)
  const path = url.pathname.replace(/\/+$/, '')
  switch (target.type) {
    case 'gotify':
      // https://gotify.net/docs/pushmsg; the priority is the application's default one.
      url.pathname = `${path.replace(/\/message$/, '')}/message`
      url.search = ''
      return {
        url: url.href,
        headers: { 'x-gotify-key': target.token },
        body: {
          title,
          // Required by Gotify.
          message: text || title,
          ...(link && { extras: { 'client::notification': { click: { url: link } } } }),
        },
      }
    case 'ntfy': {
      // https://docs.ntfy.sh/publish/#publish-as-json: posted to the root, the topic in the body.
      const slash = path.lastIndexOf('/')
      url.pathname = path.slice(0, slash + 1)
      url.search = ''
      return {
        url: url.href,
        headers: target.token ? { authorization: `Bearer ${target.token}` } : {},
        body: {
          topic: path.slice(slash + 1),
          title,
          // Empty, ntfy would show "triggered".
          message: text || title,
          ...(link && { click: link }),
        },
      }
    }
    case 'discord':
      // https://discord.com/developers/docs/resources/webhook#execute-webhook; the query is
      // kept: `thread_id` posts in a thread.
      return {
        url: url.href,
        headers: {},
        body: {
          embeds: [{ title, description: text, ...(link && { url: link }) }],
          // What an agent writes never notifies a whole server.
          allowed_mentions: { parse: [] },
        },
      }
    case 'slack': {
      // https://docs.slack.dev/messaging/formatting-message-text
      const name = escapeMarkup(title)
      const heading = link ? `<${escapeMarkup(link)}|${name}>` : name
      return {
        url: url.href,
        headers: {},
        body: { text: [`*${heading}*`, escapeMarkup(text)].filter(Boolean).join('\n') },
      }
    }
    case 'teams':
      // The Workflows app takes an adaptive card:
      // https://learn.microsoft.com/microsoftteams/platform/webhooks-and-connectors/how-to/connectors-using
      return {
        url: url.href,
        headers: {},
        body: {
          type: 'message',
          attachments: [
            {
              contentType: 'application/vnd.microsoft.card.adaptive',
              contentUrl: null,
              content: {
                $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
                type: 'AdaptiveCard',
                version: '1.2',
                body: [
                  { type: 'TextBlock', text: title, weight: 'Bolder', wrap: true },
                  // Markdown: a single line break would be lost.
                  ...(text
                    ? [{ type: 'TextBlock', text: text.replace(/\n+/g, '\n\n'), wrap: true }]
                    : []),
                ],
                ...(link && {
                  actions: [{ type: 'Action.OpenUrl', title: 'Kanbrigade', url: link }],
                }),
              },
            },
          ],
        },
      }
    case 'telegram': {
      // https://core.telegram.org/bots/api#sendmessage
      const name = escapeMarkup(title)
      const heading = link
        ? `<a href="${escapeMarkup(link).replace(/"/g, '&quot;')}">${name}</a>`
        : name
      url.pathname = `${path}/bot${target.token}/sendMessage`
      url.search = ''
      return {
        url: url.href,
        headers: {},
        body: {
          chat_id: target.chatId,
          text: [`<b>${heading}</b>`, escapeMarkup(text)].filter(Boolean).join('\n'),
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
        },
      }
    }
    case 'custom':
      return {
        url: url.href,
        // Lower case: a `Content-Type` of the user replaces the default one.
        headers: Object.fromEntries(
          (target.headers ?? []).map(({ name, value }) => [name.toLowerCase(), value]),
        ),
        body: fill(JSON.parse(target.body || DEFAULT_WEBHOOK_BODY), {
          title,
          message: text || title,
          url: link ?? '',
        }),
      }
  }
}
