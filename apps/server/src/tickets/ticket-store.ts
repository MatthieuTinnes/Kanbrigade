import type { CreateTicketBody, Ticket, TicketId, UpdateTicketBody } from '@kanbrigade/shared'

/**
 * Stockage des tickets. Première implémentation : un dossier markdown dans le
 * volume de données ; la seconde vivra dans le dépôt du projet (`.kanban/`).
 */
export interface TicketStore {
  list(): Promise<Ticket[]>
  get(id: TicketId): Promise<Ticket | undefined>
  create(input: CreateTicketBody): Promise<Ticket>
  update(id: TicketId, patch: UpdateTicketBody): Promise<Ticket | undefined>
  delete(id: TicketId): Promise<boolean>
}
