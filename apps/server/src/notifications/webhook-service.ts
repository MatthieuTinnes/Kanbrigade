import {
  SECRET_MASK,
  type NotificationWebhook,
  type NotificationWebhookBody,
  type NotificationWebhookType,
  type PushMessage,
} from '@kanbrigade/shared'
import { and, eq } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import { nanoid } from 'nanoid'
import type { Db } from '../db/client.js'
import { notificationWebhooks } from '../db/schema.js'
import { badRequest, errorInfo, HttpError, notFound } from '../lib/http-error.js'
import { maskEntries, unmaskEntries } from '../lib/secrets.js'
import { webhookRequest } from './webhook-request.js'

type Row = typeof notificationWebhooks.$inferSelect

const TIMEOUT_MS = 10_000

const WITH_TOKEN = new Set<NotificationWebhookType>(['gotify', 'ntfy', 'telegram'])

/**
 * The services (Gotify, ntfy, Slack… or any other) each user's notifications are posted to. Private
 * addresses are accepted: a self-hosted Gotify or ntfy is often on the server's own network.
 */
export class WebhookService {
  constructor(
    private readonly db: Db,
    /** Server address the links of the messages start with; empty: messages without a link. */
    private readonly publicUrl: () => string,
    private readonly log: Pick<FastifyBaseLogger, 'warn'>,
  ) {}

  list(userId: string): NotificationWebhook[] {
    return this.#rows(userId).map(toPublic)
  }

  create(userId: string, body: NotificationWebhookBody): NotificationWebhook {
    const id = nanoid()
    this.db
      .insert(notificationWebhooks)
      .values({ id, userId, ...withSecrets(body) })
      .run()
    return toPublic(this.#get(userId, id))
  }

  update(userId: string, id: string, body: NotificationWebhookBody): NotificationWebhook {
    const values = withSecrets(body, this.#get(userId, id))
    this.db.update(notificationWebhooks).set(values).where(eq(notificationWebhooks.id, id)).run()
    return toPublic(this.#get(userId, id))
  }

  remove(userId: string, id: string) {
    this.#get(userId, id)
    this.db.delete(notificationWebhooks).where(eq(notificationWebhooks.id, id)).run()
  }

  /** Sends a message to one webhook; throws when the service does not take it. */
  async send(userId: string, id: string, message: PushMessage) {
    await this.#post(this.#get(userId, id), message)
  }

  /** Sends a message to every webhook of the user; a failure is only logged. */
  async notify(userId: string, message: PushMessage) {
    await Promise.all(
      this.#rows(userId).map(async (row) => {
        try {
          await this.#post(row, message)
        } catch (error) {
          // Not the address: it may hold a secret.
          const context = { webhook: row.id, type: row.type, error: errorInfo(error) }
          this.log.warn(context, 'webhook notification not sent')
        }
      }),
    )
  }

  async #post(row: Row, message: PushMessage) {
    const { url, headers, body } = webhookRequest(row, message, this.publicUrl())
    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        // A redirected POST would lose its body, and give the token to another host.
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (error) {
      const { message: detail, cause } = error as Error
      throw new HttpError(502, 'webhookUnreachable', {
        // `fetch failed` says nothing, its cause does; without a message, it has a code.
        detail:
          (cause as Error | undefined)?.message || (cause as { code?: string })?.code || detail,
      })
    }
    await response.body?.cancel()
    if (!response.ok) throw new HttpError(502, 'webhookRefused', { status: response.status })
  }

  #rows(userId: string): Row[] {
    return this.db
      .select()
      .from(notificationWebhooks)
      .where(eq(notificationWebhooks.userId, userId))
      .orderBy(notificationWebhooks.createdAt)
      .all()
  }

  #get(userId: string, id: string): Row {
    const row = this.db
      .select()
      .from(notificationWebhooks)
      .where(and(eq(notificationWebhooks.id, id), eq(notificationWebhooks.userId, userId)))
      .get()
    if (!row) throw notFound('webhookNotFound')
    return row
  }
}

/**
 * The address of a Discord webhook ends with its token. Those of other services often hold one
 * too, anywhere after the host (Slack, Teams, n8n…).
 */
function maskUrl({ type, url }: Pick<Row, 'type' | 'url'>): string {
  if (type === 'discord') return url.replace(/(\/webhooks\/\d+\/)[^/?#]+/, `$1${SECRET_MASK}`)
  if (type === 'slack' || type === 'teams' || type === 'custom') {
    return url.replace(/^(https?:\/\/[^/?#]+)[/?#].+$/i, `$1/${SECRET_MASK}`)
  }
  return url
}

function toPublic(row: Row): NotificationWebhook {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    url: maskUrl(row),
    token: row.token && SECRET_MASK,
    chatId: row.chatId,
    headers: maskEntries(row.headers),
    body: row.body,
    createdAt: row.createdAt,
  }
}

/** The values to store: the secrets sent back masked are the stored ones. */
function withSecrets(body: NotificationWebhookBody, stored?: Row) {
  const previous = stored?.type === body.type ? stored : undefined
  const url = previous && body.url === maskUrl(previous) ? previous.url : body.url
  if (url.includes(SECRET_MASK)) throw badRequest('webhookUrlMasked')
  let token = body.token ?? ''
  if (token === SECRET_MASK) token = previous?.token ?? ''
  if (body.type === 'gotify' && !token) throw badRequest('gotifyTokenRequired')
  if (body.type === 'telegram' && !token) throw badRequest('telegramTokenExpected')
  const custom = body.type === 'custom'
  return {
    type: body.type,
    name: body.name ?? '',
    url,
    // The other services have their secret in the address or in the headers.
    token: WITH_TOKEN.has(body.type) ? token : '',
    chatId: body.type === 'telegram' ? (body.chatId ?? '') : '',
    headers: custom ? unmaskEntries(body.headers ?? [], previous?.headers) : [],
    body: custom ? (body.body ?? '') : '',
  }
}
