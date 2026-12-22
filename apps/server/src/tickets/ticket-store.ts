import type {
  ColumnId,
  CreateTicketBody,
  InvalidTicketFile,
  Ticket,
  TicketAttachment,
  TicketId,
  TicketMeta,
  UpdateTicketBody,
} from '@kanbrigade/shared'

/**
 * Changes of a ticket: the API's, plus its archiving (`undefined` unarchives). `position: 'end'`
 * puts it after the other tickets of its column, computed with the change (two tickets moved at
 * once do not take the same place).
 */
export type TicketPatch = Omit<UpdateTicketBody, 'position'> &
  Partial<Pick<TicketMeta, 'archivedAt'>> & { position?: number | 'end' }

/** A ticket before and after a change, read and written in one go. */
export interface TicketChange {
  before: Ticket
  after: Ticket
}

/** What only the server sets on a new ticket: where an automation takes it from. */
export type TicketOrigin = Pick<TicketMeta, 'source' | 'branch' | 'prUrl'>

/**
 * Ticket storage. First implementation: a markdown folder in the data volume;
 * the second one will live in the project's repository (`.kanban/`).
 */
export interface TicketStore {
  /** The tickets that can be read: an invalid file is left out (see `scan`). */
  list(): Promise<Ticket[]>
  /** The tickets, and the files left out because they cannot be read. */
  scan(): Promise<{ tickets: Ticket[]; invalid: InvalidTicketFile[] }>
  get(id: TicketId): Promise<Ticket | undefined>
  /** At the end of its column; `meta`: what only the server sets (an automation's source). */
  create(input: CreateTicketBody & { status: ColumnId }, meta?: TicketOrigin): Promise<Ticket>
  /**
   * Reaching the end column sets `doneAt`; leaving it clears `doneAt` and `archivedAt` (the ticket
   * goes back on the board).
   */
  update(id: TicketId, patch: TicketPatch): Promise<TicketChange | undefined>
  /** Deletes the ticket and its attachments. */
  delete(id: TicketId): Promise<boolean>

  listAttachments(id: TicketId): Promise<TicketAttachment[]>
  /** Absolute path of an existing attachment, `undefined` for any other name. */
  attachmentPath(id: TicketId, name: string): Promise<string | undefined>
  /** Stores a file under a sanitized, unique name; the caller checks its type and size. */
  addAttachment(id: TicketId, name: string, data: Buffer): Promise<TicketAttachment>
  deleteAttachment(id: TicketId, name: string): Promise<boolean>
}
