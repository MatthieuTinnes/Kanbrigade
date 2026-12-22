import {
  attachmentKind,
  findColumn,
  MAX_ATTACHMENT_SIZE,
  sanitizeAttachmentName,
  type CreateTicketBody,
  type Ticket,
  type TicketAttachment,
  type TicketId,
} from '@kanbrigade/shared'
import type { EventBus } from '../events/event-bus.js'
import { badRequest, conflict, HttpError, notFound } from '../lib/http-error.js'
import type { ProjectService } from '../projects/project-service.js'
import type { TicketOrigin, TicketPatch } from './ticket-store.js'

type StatusListener = (projectId: string, ticket: Ticket, previous: Ticket | undefined) => void

/** Access to a project's tickets, publishing the events. */
export class TicketService {
  readonly #statusListeners: StatusListener[] = []

  constructor(
    private readonly projects: ProjectService,
    private readonly events: EventBus,
  ) {}

  /** Notified when a ticket arrives in a column (creation or move). */
  onStatusChange(listener: StatusListener) {
    this.#statusListeners.push(listener)
  }

  list(projectId: string): Promise<Ticket[]> {
    return this.#store(projectId).list()
  }

  async get(projectId: string, id: TicketId): Promise<Ticket> {
    const ticket = await this.#store(projectId).get(id)
    if (!ticket) throw notFound('ticketNotFound')
    return ticket
  }

  /**
   * In the given column, else the entry column of the project's workflow. `meta`: internal, what
   * the API never sets (`TicketOrigin`).
   */
  async create(projectId: string, input: CreateTicketBody, meta?: TicketOrigin): Promise<Ticket> {
    const status = input.status ?? this.projects.get(projectId).workflow.entry
    this.#assertColumn(projectId, status)
    const ticket = await this.#store(projectId).create({ ...input, status }, meta)
    this.events.publish({ type: 'ticket.created', projectId, ticket })
    void this.projects.publish(projectId)
    this.#notify(projectId, ticket, undefined)
    return ticket
  }

  async update(projectId: string, id: TicketId, patch: TicketPatch): Promise<Ticket> {
    if (patch.status !== undefined) this.#assertColumn(projectId, patch.status)
    // The previous state comes from the change itself: read apart, two moves at once would
    // both see the ticket arrive.
    const change = await this.#store(projectId).update(id, patch)
    if (!change) throw notFound('ticketNotFound')
    const { before, after: ticket } = change
    this.events.publish({ type: 'ticket.updated', projectId, ticket })
    if (ticket.status !== before.status) this.#notify(projectId, ticket, before)
    return ticket
  }

  /** Hides a Done ticket from the board; it stays in the archives. */
  async archive(projectId: string, id: TicketId): Promise<Ticket> {
    const ticket = await this.get(projectId, id)
    if (ticket.status !== this.projects.get(projectId).workflow.done) {
      throw conflict('ticketNotArchivable')
    }
    if (ticket.archivedAt) return ticket
    return this.update(projectId, id, { archivedAt: new Date().toISOString() })
  }

  /** Puts an archived ticket back in the Done column. */
  async unarchive(projectId: string, id: TicketId): Promise<Ticket> {
    const ticket = await this.get(projectId, id)
    if (!ticket.archivedAt) return ticket
    return this.update(projectId, id, { archivedAt: undefined })
  }

  async delete(projectId: string, id: TicketId): Promise<void> {
    if (!(await this.#store(projectId).delete(id))) throw notFound('ticketNotFound')
    this.events.publish({ type: 'ticket.deleted', projectId, ticketId: id })
    void this.projects.publish(projectId)
  }

  /** Checks every file first, so that a refused file does not leave the others half added. */
  async addAttachments(
    projectId: string,
    id: TicketId,
    files: { name: string; data: Buffer }[],
  ): Promise<TicketAttachment[]> {
    const store = this.#store(projectId)
    if (!(await store.get(id))) throw notFound('ticketNotFound')
    if (!files.length) throw badRequest('noFileReceived')
    for (const file of files) checkAttachment(file.name, file.data.length)
    const added: TicketAttachment[] = []
    for (const file of files) added.push(await store.addAttachment(id, file.name, file.data))
    await this.#publishUpdated(projectId, id)
    return added
  }

  async deleteAttachment(projectId: string, id: TicketId, name: string): Promise<void> {
    if (!(await this.#store(projectId).deleteAttachment(id, name))) {
      throw notFound('attachmentNotFound', { name })
    }
    await this.#publishUpdated(projectId, id)
  }

  /** Path and metadata of an attachment, to serve it or hand it to an agent. */
  async attachmentFile(
    projectId: string,
    id: TicketId,
    name: string,
  ): Promise<{ path: string; attachment: TicketAttachment }> {
    const ticket = await this.get(projectId, id)
    const attachment = ticket.attachments.find((a) => a.name === name)
    const path = attachment && (await this.attachmentPath(projectId, id, name))
    if (!attachment || !path) throw notFound('attachmentNotFound', { name })
    return { path, attachment }
  }

  /** Absolute path of an attachment, `undefined` when it does not exist. */
  attachmentPath(projectId: string, id: TicketId, name: string): Promise<string | undefined> {
    return this.#store(projectId).attachmentPath(id, name)
  }

  async #publishUpdated(projectId: string, id: TicketId) {
    const ticket = await this.get(projectId, id)
    this.events.publish({ type: 'ticket.updated', projectId, ticket })
  }

  #store(projectId: string) {
    if (this.projects.get(projectId).status !== 'ready') {
      throw conflict('projectNotCloned')
    }
    return this.projects.tickets(projectId)
  }

  #assertColumn(projectId: string, status: string) {
    if (!findColumn(this.projects.get(projectId).workflow, status)) {
      throw badRequest('columnNotInWorkflow', { column: status })
    }
  }

  #notify(projectId: string, ticket: Ticket, previous: Ticket | undefined) {
    for (const listener of this.#statusListeners) listener(projectId, ticket, previous)
  }
}

/** Type from the extension (shared allow list) and size, whatever the browser claims. */
function checkAttachment(name: string, size: number) {
  if (!sanitizeAttachmentName(name) || !attachmentKind(sanitizeAttachmentName(name))) {
    throw badRequest('attachmentTypeUnsupported', { name })
  }
  if (size > MAX_ATTACHMENT_SIZE) throw tooLarge(name)
}

export const tooLarge = (name: string) =>
  new HttpError(413, 'attachmentTooLarge', { name, max: MAX_ATTACHMENT_SIZE / 1024 / 1024 })
