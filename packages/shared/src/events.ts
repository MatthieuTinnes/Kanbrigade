import { z } from 'zod'
import { AgentQuestion, AgentRun } from './agent-run.js'
import { Ticket, TicketId } from './ticket.js'

/**
 * Flux d'événements unique de la plateforme, consommé par le WebSocket
 * et par le module de notifications (ntfy / Web Push).
 */
export const ServerEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ticket.created'), ticket: Ticket }),
  z.object({ type: z.literal('ticket.updated'), ticket: Ticket }),
  z.object({ type: z.literal('ticket.deleted'), ticketId: TicketId }),
  z.object({ type: z.literal('run.updated'), run: AgentRun }),
  z.object({ type: z.literal('agent.question'), question: AgentQuestion }),
  z.object({ type: z.literal('agent.output'), runId: z.string(), chunk: z.string() }),
  z.object({ type: z.literal('pr.created'), ticketId: TicketId, url: z.url() }),
  z.object({ type: z.literal('review.done'), ticketId: TicketId, runId: z.string() }),
  z.object({ type: z.literal('apk.ready'), ticketId: TicketId, url: z.string() }),
])
export type ServerEvent = z.infer<typeof ServerEvent>
export type ServerEventType = ServerEvent['type']
