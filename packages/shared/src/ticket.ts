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

/** Numéro de PR/MR extrait de son URL (`…/pull/87`, `…/merge_requests/12`). */
export function prNumber(url: string | undefined): number | undefined {
  const match = url?.match(/\/(?:pull|pulls|merge_requests)\/(\d+)/)
  return match ? Number(match[1]) : undefined
}

export interface Checkbox {
  text: string
  checked: boolean
}

/** Cases à cocher markdown (`- [x] …`) du corps d'un ticket. */
export function ticketCheckboxes(body: string): Checkbox[] {
  return [...body.matchAll(/^\s*[-*] \[([ xX])\] (.+)$/gm)].map((m) => ({
    checked: m[1] !== ' ',
    text: m[2]!.trim(),
  }))
}
