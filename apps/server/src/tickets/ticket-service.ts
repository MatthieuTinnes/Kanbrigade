import type { CreateTicketBody, Ticket, TicketId, UpdateTicketBody } from '@kanbrigade/shared'
import type { EventBus } from '../events/event-bus.js'
import { HttpError, notFound } from '../lib/http-error.js'
import type { ProjectService } from '../projects/project-service.js'

type StatusListener = (projectId: string, ticket: Ticket, previous: Ticket | undefined) => void

/** Accès aux tickets d'un projet, avec publication des événements. */
export class TicketService {
  readonly #statusListeners: StatusListener[] = []

  constructor(
    private readonly projects: ProjectService,
    private readonly events: EventBus,
  ) {}

  /** Prévenu quand un ticket arrive dans une colonne (création ou déplacement). */
  onStatusChange(listener: StatusListener) {
    this.#statusListeners.push(listener)
  }

  list(projectId: string): Promise<Ticket[]> {
    return this.#store(projectId).list()
  }

  async get(projectId: string, id: TicketId): Promise<Ticket> {
    const ticket = await this.#store(projectId).get(id)
    if (!ticket) throw notFound('Ticket')
    return ticket
  }

  async create(projectId: string, input: CreateTicketBody): Promise<Ticket> {
    const ticket = await this.#store(projectId).create(input)
    this.events.publish({ type: 'ticket.created', projectId, ticket })
    void this.projects.publish(projectId)
    this.#notify(projectId, ticket, undefined)
    return ticket
  }

  async update(projectId: string, id: TicketId, patch: UpdateTicketBody): Promise<Ticket> {
    const store = this.#store(projectId)
    const previous = await store.get(id)
    if (!previous) throw notFound('Ticket')
    const ticket = await store.update(id, patch)
    if (!ticket) throw notFound('Ticket')
    this.events.publish({ type: 'ticket.updated', projectId, ticket })
    if (ticket.status !== previous.status) this.#notify(projectId, ticket, previous)
    return ticket
  }

  async delete(projectId: string, id: TicketId): Promise<void> {
    if (!(await this.#store(projectId).delete(id))) throw notFound('Ticket')
    this.events.publish({ type: 'ticket.deleted', projectId, ticketId: id })
    void this.projects.publish(projectId)
  }

  #store(projectId: string) {
    if (this.projects.get(projectId).status !== 'ready') {
      throw new HttpError(409, 'Le dépôt du projet n’est pas encore cloné')
    }
    return this.projects.tickets(projectId)
  }

  #notify(projectId: string, ticket: Ticket, previous: Ticket | undefined) {
    for (const listener of this.#statusListeners) listener(projectId, ticket, previous)
  }
}
