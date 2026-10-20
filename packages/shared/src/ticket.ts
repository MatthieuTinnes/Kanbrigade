import { z } from 'zod'
import { ColumnId } from './column.js'

export const TicketId = z.coerce.number().int().positive()
export type TicketId = z.infer<typeof TicketId>

/** Métadonnées stockées dans le frontmatter YAML du fichier markdown. */
export const TicketMeta = z.object({
  id: TicketId,
  title: z.string().min(1),
  status: ColumnId,
  /** Ordre du ticket dans sa colonne. */
  position: z.number(),
  branch: z.string().optional(),
  prUrl: z.url().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type TicketMeta = z.infer<typeof TicketMeta>

export const Ticket = TicketMeta.extend({
  slug: z.string(),
  /** Corps markdown du ticket. */
  body: z.string(),
})
export type Ticket = z.infer<typeof Ticket>

export function slugify(title: string): string {
  return title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

/** Nom de la branche Git associée à un ticket : `ticket/42-slug`. */
export function ticketBranch(ticket: Pick<Ticket, 'id' | 'slug'>): string {
  return `ticket/${ticket.id}-${ticket.slug}`
}
