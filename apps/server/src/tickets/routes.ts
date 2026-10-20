import { ApiError, CreateTicketBody, Ticket, TicketId, UpdateTicketBody } from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { EventBus } from '../events/event-bus.js'
import type { TicketStore } from './ticket-store.js'

const Params = z.object({ id: TicketId })

export const ticketRoutes: FastifyPluginAsyncZod<{
  tickets: TicketStore
  events: EventBus
}> = async (app, { tickets, events }) => {
  app.get('/tickets', { schema: { tags: ['tickets'], response: { 200: z.array(Ticket) } } }, () =>
    tickets.list(),
  )

  app.get(
    '/tickets/:id',
    { schema: { tags: ['tickets'], params: Params, response: { 200: Ticket, 404: ApiError } } },
    async (request, reply) => {
      const ticket = await tickets.get(request.params.id)
      return ticket ?? reply.code(404).send({ error: 'Ticket introuvable' })
    },
  )

  app.post(
    '/tickets',
    { schema: { tags: ['tickets'], body: CreateTicketBody, response: { 201: Ticket } } },
    async (request, reply) => {
      const ticket = await tickets.create(request.body)
      events.publish({ type: 'ticket.created', ticket })
      return reply.code(201).send(ticket)
    },
  )

  app.patch(
    '/tickets/:id',
    {
      schema: {
        tags: ['tickets'],
        params: Params,
        body: UpdateTicketBody,
        response: { 200: Ticket, 404: ApiError },
      },
    },
    async (request, reply) => {
      const ticket = await tickets.update(request.params.id, request.body)
      if (!ticket) return reply.code(404).send({ error: 'Ticket introuvable' })
      events.publish({ type: 'ticket.updated', ticket })
      return ticket
    },
  )

  app.delete(
    '/tickets/:id',
    { schema: { tags: ['tickets'], params: Params, response: { 204: z.null(), 404: ApiError } } },
    async (request, reply) => {
      if (!(await tickets.delete(request.params.id))) {
        return reply.code(404).send({ error: 'Ticket introuvable' })
      }
      events.publish({ type: 'ticket.deleted', ticketId: request.params.id })
      return reply.code(204).send(null)
    },
  )
}
