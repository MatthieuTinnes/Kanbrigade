import type { PushDevice, PushMessage, PushSubscriptionBody } from '@kanbrigade/shared'
import { and, eq } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import { nanoid } from 'nanoid'
import { sendNotification, WebPushError } from 'web-push'
import type { Db } from '../db/client.js'
import { pushSubscriptions } from '../db/schema.js'
import { HttpError } from '../lib/http-error.js'
import type { VapidKeys } from './vapid.js'

export interface PushTarget {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

/** Delivers a message to a browser's push service; replaced by a fake in the tests. */
export interface PushSender {
  /** Throws a `WebPushError` (or any error with a `statusCode`) when the service refuses it. */
  send(target: PushTarget, message: PushMessage): Promise<void>
}

/** Push service statuses meaning the subscription no longer exists. */
const GONE = new Set([404, 410])

/** Sends through the browsers' push services, signed with the instance's VAPID keys. */
export class WebPushSender implements PushSender {
  constructor(
    private readonly keys: VapidKeys,
    /** Contact of the instance for the push services: an https: URL or a mailto: address. */
    private readonly subject: () => string,
  ) {}

  async send(target: PushTarget, message: PushMessage) {
    await sendNotification(target, JSON.stringify(message), {
      vapidDetails: { subject: this.subject(), ...this.keys },
      // A notification still useful a day later; past that, it is dropped.
      TTL: 24 * 60 * 60,
      urgency: 'high',
      timeout: 10_000,
    })
  }
}

/** The devices of each user that receive their notifications. */
export class PushService {
  constructor(
    private readonly db: Db,
    private readonly keys: VapidKeys,
    private readonly sender: PushSender,
    private readonly log: FastifyBaseLogger,
  ) {}

  get publicKey(): string {
    return this.keys.publicKey
  }

  devices(userId: string): PushDevice[] {
    return this.db
      .select({
        id: pushSubscriptions.id,
        label: pushSubscriptions.label,
        endpoint: pushSubscriptions.endpoint,
        createdAt: pushSubscriptions.createdAt,
      })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId))
      .orderBy(pushSubscriptions.createdAt)
      .all()
  }

  /**
   * Records a browser's subscription. A browser already known (same endpoint) keeps its row,
   * with its new keys and owner: the last user to enable it on that browser receives.
   */
  subscribe(userId: string, body: PushSubscriptionBody): PushDevice {
    const values = {
      userId,
      endpoint: body.endpoint,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
      label: body.label ?? '',
    }
    this.db
      .insert(pushSubscriptions)
      .values({ id: nanoid(), ...values })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: values })
      .run()
    return this.devices(userId).find((device) => device.endpoint === body.endpoint)!
  }

  unsubscribe(userId: string, id: string) {
    const removed = this.db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.id, id), eq(pushSubscriptions.userId, userId)))
      .run()
    if (!removed.changes) throw new HttpError(404, 'Appareil introuvable')
  }

  /** Sends a message to every device of the user; returns how many received it. */
  async notify(userId: string, message: PushMessage): Promise<number> {
    const targets = this.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId))
      .all()
    const results = await Promise.all(
      targets.map(async (row) => {
        try {
          await this.sender.send(
            { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
            message,
          )
          return true
        } catch (error) {
          const status = (error as Partial<WebPushError>).statusCode
          if (status !== undefined && GONE.has(status)) {
            // Unsubscribed, or the browser's data was cleared: the device is gone.
            this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, row.id)).run()
          } else {
            this.log.warn({ err: error, status }, 'Web Push notification not sent')
          }
          return false
        }
      }),
    )
    return results.filter(Boolean).length
  }
}
