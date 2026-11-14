import { z } from 'zod'

/** Public VAPID key of the server, the `applicationServerKey` of the browsers' subscriptions. */
export const PushKey = z.object({ publicKey: z.string() })
export type PushKey = z.infer<typeof PushKey>

/** A browser's push subscription (`PushSubscription.toJSON()`), sent when notifications are enabled. */
export const PushSubscriptionBody = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(2048),
  keys: z.object({ p256dh: z.string().min(1).max(256), auth: z.string().min(1).max(256) }),
  /** What the user recognizes the device by (browser and system). */
  label: z.string().max(120).default(''),
})
export type PushSubscriptionBody = z.input<typeof PushSubscriptionBody>

/** A device that receives the user's notifications. */
export const PushDevice = z.object({
  id: z.string(),
  label: z.string(),
  /** Lets a browser recognize its own subscription in the list. */
  endpoint: z.string(),
  createdAt: z.string(),
})
export type PushDevice = z.infer<typeof PushDevice>

export const PushTestResult = z.object({ sent: z.number().int() })
export type PushTestResult = z.infer<typeof PushTestResult>

/** Payload of a push message, read by the service worker. */
export const PushMessage = z.object({
  title: z.string(),
  body: z.string(),
  /** Path of the interface the notification opens. */
  url: z.string(),
  /** A newer notification with the same tag replaces the older one (one per ticket). */
  tag: z.string().optional(),
})
export type PushMessage = z.infer<typeof PushMessage>
