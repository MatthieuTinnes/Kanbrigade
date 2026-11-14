import type { PushDevice } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'

/**
 * What this browser can do: `insecure` without HTTPS (localhost aside), `unsupported` without
 * service worker or Push API (iOS before 16.4, or Safari outside the home screen app).
 */
export type PushSupport = 'ok' | 'insecure' | 'unsupported'

function support(): PushSupport {
  if (typeof window === 'undefined') return 'unsupported'
  if (!window.isSecureContext) return 'insecure'
  const ok = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  return ok ? 'ok' : 'unsupported'
}

const base64Url = (bytes: ArrayBuffer | null | undefined) =>
  bytes
    ? btoa(String.fromCharCode(...new Uint8Array(bytes)))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '')
    : ''

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

/** "Firefox · Android": how the user tells their devices apart in the list. */
function deviceLabel(): string {
  const ua = navigator.userAgent
  const browser =
    [
      ['Edge', /Edg\//],
      ['Firefox', /Firefox\//],
      ['Chrome', /Chrome\//],
      ['Safari', /Safari\//],
    ].find(([, pattern]) => (pattern as RegExp).test(ua))?.[0] ?? ''
  const system =
    [
      ['Android', /Android/],
      ['iOS', /iPhone|iPad/],
      ['macOS', /Mac OS X/],
      ['Windows', /Windows/],
      ['Linux', /Linux/],
    ].find(([, pattern]) => (pattern as RegExp).test(ua))?.[0] ?? ''
  return [browser, system].filter(Boolean).join(' · ')
}

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  return support() === 'ok' ? navigator.serviceWorker.getRegistration() : undefined
}

async function currentSubscription(): Promise<PushSubscription | null> {
  return (await (await registration())?.pushManager.getSubscription()) ?? null
}

/** The devices that receive the user's notifications, this browser among them or not. */
export const usePushStore = defineStore('push', () => {
  const devices = ref<PushDevice[]>([])
  /** Endpoint of this browser's subscription, if it has one. */
  const endpoint = ref<string>()
  const permission = ref<NotificationPermission>(
    typeof Notification === 'undefined' ? 'default' : Notification.permission,
  )
  const browserSupport = support()

  /** This browser receives the notifications: subscribed, and known to the server. */
  const enabled = computed(
    () => !!endpoint.value && devices.value.some((d) => d.endpoint === endpoint.value),
  )

  async function load() {
    devices.value = await api.pushDevices()
    endpoint.value = (await currentSubscription())?.endpoint
  }

  async function enable() {
    permission.value = await Notification.requestPermission()
    if (permission.value !== 'granted') return
    const worker = await registration()
    // No service worker in development (`vite dev`): only the build has one.
    if (!worker) throw new Error('no service worker')
    const { publicKey } = await api.pushKey()
    let subscription = await worker.pushManager.getSubscription()
    // Subscribed with another key (the server's data was reset): subscribe again.
    if (subscription && base64Url(subscription.options.applicationServerKey) !== publicKey) {
      await subscription.unsubscribe()
      subscription = null
    }
    subscription ??= await worker.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: fromBase64Url(publicKey),
    })
    const keys = subscription.toJSON().keys ?? {}
    await api.addPushDevice({
      endpoint: subscription.endpoint,
      keys: { p256dh: keys.p256dh ?? '', auth: keys.auth ?? '' },
      label: deviceLabel(),
    })
    await load()
  }

  /** Stops the notifications of a device; this browser's also drops its subscription. */
  async function remove(id: string) {
    const device = devices.value.find((d) => d.id === id)
    await api.removePushDevice(id)
    if (device && device.endpoint === endpoint.value)
      await (await currentSubscription())?.unsubscribe()
    await load()
  }

  async function disable() {
    const device = devices.value.find((d) => d.endpoint === endpoint.value)
    if (device) await remove(device.id)
    else await (await currentSubscription())?.unsubscribe()
    endpoint.value = undefined
  }

  /** At logout: the next user of this browser does not get this user's notifications. */
  async function forgetThisDevice() {
    const subscription = await currentSubscription()
    if (!subscription) return
    const device = (await api.pushDevices()).find((d) => d.endpoint === subscription.endpoint)
    if (device) await api.removePushDevice(device.id)
    await subscription.unsubscribe()
  }

  const test = async () => (await api.testPush()).sent

  return {
    devices,
    endpoint,
    permission,
    support: browserSupport,
    enabled,
    load,
    enable,
    disable,
    remove,
    forgetThisDevice,
    test,
  }
})
