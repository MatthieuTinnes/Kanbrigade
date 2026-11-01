import type {
  CreateTicketBody,
  Ticket,
  TicketAttachment,
  TicketId,
  UpdateTicketBody,
} from '@kanbrigade/shared'

/**
 * Ticket storage. First implementation: a markdown folder in the data volume;
 * the second one will live in the project's repository (`.kanban/`).
 */
export interface TicketStore {
  list(): Promise<Ticket[]>
  get(id: TicketId): Promise<Ticket | undefined>
  create(input: CreateTicketBody): Promise<Ticket>
  update(id: TicketId, patch: UpdateTicketBody): Promise<Ticket | undefined>
  /** Deletes the ticket and its attachments. */
  delete(id: TicketId): Promise<boolean>

  listAttachments(id: TicketId): Promise<TicketAttachment[]>
  /** Absolute path of an existing attachment, `undefined` for any other name. */
  attachmentPath(id: TicketId, name: string): Promise<string | undefined>
  /** Stores a file under a sanitized, unique name; the caller checks its type and size. */
  addAttachment(id: TicketId, name: string, data: Buffer): Promise<TicketAttachment>
  deleteAttachment(id: TicketId, name: string): Promise<boolean>
}
