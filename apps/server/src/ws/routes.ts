import type { FastifyPluginAsync } from 'fastify'
import type { EventBus } from '../events/event-bus.js'

export const wsRoutes: FastifyPluginAsync<{ events: EventBus }> = async (app, { events }) => {
  app.get('/ws', { websocket: true }, (socket) => {
    const unsubscribe = events.subscribe((event) => socket.send(JSON.stringify(event)))
    socket.on('close', unsubscribe)
  })
}
