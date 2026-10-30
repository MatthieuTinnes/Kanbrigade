import type {
  CreateTicketBody,
  Ticket,
  TicketAttachment,
  TicketId,
  UpdateTicketBody,
} from '@kanbrigade/shared'

/**
 * Stockage des tickets. Première implémentation : un dossier markdown dans le
 * volume de données ; la seconde vivra dans le dépôt du projet (`.kanban/`).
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
