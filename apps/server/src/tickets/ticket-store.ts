import type {
  CreateTicketBody,
  Ticket,
  TicketAttachment,
  TicketId,
  TicketMeta,
  UpdateTicketBody,
} from '@kanbrigade/shared'

/** Changes of a ticket: the API's, plus its archiving (`undefined` unarchives). */
export type TicketPatch = UpdateTicketBody & Partial<Pick<TicketMeta, 'archivedAt'>>

/**
 * Ticket storage. First implementation: a markdown folder in the data volume;
 * the second one will live in the project's repository (`.kanban/`).
 */
export interface TicketStore {
  list(): Promise<Ticket[]>
  get(id: TicketId): Promise<Ticket | undefined>
  create(input: CreateTicketBody): Promise<Ticket>
  /**
   * Reaching Done sets `doneAt`; leaving it clears `doneAt` and `archivedAt` (the ticket goes
   * back on the board).
   */
  update(id: TicketId, patch: TicketPatch): Promise<Ticket | undefined>
  /** Deletes the ticket and its attachments. */
  delete(id: TicketId): Promise<boolean>

  listAttachments(id: TicketId): Promise<TicketAttachment[]>
  /** Absolute path of an existing attachment, `undefined` for any other name. */
  attachmentPath(id: TicketId, name: string): Promise<string | undefined>
  /** Stores a file under a sanitized, unique name; the caller checks its type and size. */
  addAttachment(id: TicketId, name: string, data: Buffer): Promise<TicketAttachment>
  deleteAttachment(id: TicketId, name: string): Promise<boolean>
}
