/// <reference lib="webworker" />
import type { PushMessage } from '@kanbrigade/shared'
import { clientsClaim } from 'workbox-core'
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'

declare let self: ServiceWorkerGlobalScope

// A new version takes over the open pages at once (`registerType: 'autoUpdate'`).
void self.skipWaiting()
clientsClaim()

precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()
// The SPA's routes open the cached index.html; the API, the WebSockets and the MCP servers never
// go through the cache.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('index.html'), {
    denylist: [/^\/api/, /^\/ws/, /^\/mcp/],
  }),
)

self.addEventListener('push', (event) => {
  let message: PushMessage
  try {
    message = event.data?.json() as PushMessage
  } catch {
    return
  }
  if (!message?.title) return
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      tag: message.tag,
      icon: '/icon.svg',
      data: { url: message.url },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const path = (event.notification.data as { url?: string } | null)?.url
  // Only a path of the interface: the notification never opens another site.
  const url = typeof path === 'string' && /^\/(?!\/)/.test(path) ? path : '/'
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const open = windows[0]
      if (!open) {
        await self.clients.openWindow(url)
        return
      }
      await open.focus()
      // The page shows it through its router (`main.ts`), without reloading.
      open.postMessage({ type: 'navigate', url })
    })(),
  )
})
