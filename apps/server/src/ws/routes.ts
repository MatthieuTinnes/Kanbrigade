import type { WebSocket } from '@fastify/websocket'
import type { FastifyPluginAsync } from 'fastify'
import { eventAudience, type AudienceLookups } from '../events/audience.js'
import type { EventBus } from '../events/event-bus.js'

/** Event stream of the interface: each user only receives the events of their projects. */
export const wsRoutes: FastifyPluginAsync<{ events: EventBus; audience: AudienceLookups }> = async (
  app,
  { events, audience },
) => {
  const clients = new Map<WebSocket, string>()
  const unsubscribe = events.subscribe((event) => {
    if (!clients.size) return
    const to = eventAudience(event, audience)
    if (to === undefined) return
    const data = JSON.stringify(event)
    for (const [socket, userId] of clients) {
      if (to === null || to === userId) socket.send(data)
    }
  })
  app.addHook('onClose', async () => unsubscribe())

  app.get('/ws', { websocket: true }, (socket, request) => {
    clients.set(socket, request.user!.id)
    socket.on('close', () => clients.delete(socket))
  })
}
