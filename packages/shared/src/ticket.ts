import { z } from 'zod'
import { ColumnId } from './column.js'
import { isGitArgument } from './git.js'

/** Web address shown as a link: `javascript:` or `data:` would run in the interface. */
export const HttpUrl = z.url({ protocol: /^https?$/, error: 'httpUrlExpected' })

export const TicketId = z.coerce.number().int().positive()
export type TicketId = z.infer<typeof TicketId>

/** What an automation created the ticket from. */
export const TicketSource = z.object({
  kind: z.enum(['issue', 'pr']),
  url: HttpUrl,
  number: z.number().int().positive(),
})
export type TicketSource = z.infer<typeof TicketSource>

/** Metadata stored in the YAML frontmatter of the markdown file. */
export const TicketMeta = z.object({
  id: TicketId,
  title: z.string().min(1),
  status: ColumnId,
  /** Order of the ticket in its column. */
  position: z.number(),
  branch: z.string().refine(isGitArgument, 'gitArgumentDash').optional(),
  prUrl: HttpUrl.optional(),
  source: TicketSource.optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** When the ticket last reached Done; cleared when it leaves. */
  doneAt: z.iso.datetime().optional(),
  /**
   * When the ticket was archived (Done tickets only): hidden from the board, listed in the
   * archives. Cleared when the ticket leaves Done.
   */
  archivedAt: z.iso.datetime().optional(),
})
export type TicketMeta = z.infer<typeof TicketMeta>

export const TicketAttachmentKind = z.enum(['image', 'text'])
export type TicketAttachmentKind = z.infer<typeof TicketAttachmentKind>

/** File attached to a ticket, stored next to the tickets in `attachments/<id>/`. */
export const TicketAttachment = z.object({
  name: z.string(),
  size: z.number().int().nonnegative(),
  mimeType: z.string(),
  kind: TicketAttachmentKind,
  createdAt: z.iso.datetime(),
})
export type TicketAttachment = z.infer<typeof TicketAttachment>

export const Ticket = TicketMeta.extend({
  slug: z.string(),
  /** Markdown body of the ticket. */
  body: z.string(),
  /** Computed when reading the ticket, never written to the frontmatter. */
  attachments: z.array(TicketAttachment),
})
export type Ticket = z.infer<typeof Ticket>

/** Maximum size of an attachment: 10 MB. */
export const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024

const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}

// No SVG: it can embed scripts.
const TEXT_TYPES: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  json: 'application/json',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  toml: 'text/plain',
  ini: 'text/plain',
  log: 'text/plain',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  xml: 'application/xml',
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  scss: 'text/plain',
  sql: 'text/plain',
  diff: 'text/plain',
  patch: 'text/plain',
  js: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  ts: 'text/plain',
  tsx: 'text/plain',
  jsx: 'text/plain',
  vue: 'text/plain',
  py: 'text/plain',
  rb: 'text/plain',
  go: 'text/plain',
  rs: 'text/plain',
  java: 'text/plain',
  kt: 'text/plain',
  kts: 'text/plain',
  gradle: 'text/plain',
  swift: 'text/plain',
  c: 'text/plain',
  h: 'text/plain',
  cpp: 'text/plain',
  hpp: 'text/plain',
  cs: 'text/plain',
  php: 'text/plain',
  sh: 'text/plain',
  ps1: 'text/plain',
}

/** Allowed attachment extensions and the MIME type they are served with. */
export const ATTACHMENT_TYPES: Readonly<Record<string, string>> = { ...IMAGE_TYPES, ...TEXT_TYPES }

/** `accept` attribute of the attachment file inputs. */
export const ATTACHMENT_ACCEPT = Object.keys(ATTACHMENT_TYPES)
  .map((ext) => `.${ext}`)
  .join(',')

function extension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/** Kind of an attachment from its extension, `undefined` when the type is not allowed. */
export function attachmentKind(name: string): TicketAttachmentKind | undefined {
  const ext = extension(name)
  if (Object.hasOwn(IMAGE_TYPES, ext)) return 'image'
  if (Object.hasOwn(TEXT_TYPES, ext)) return 'text'
  return undefined
}

/** MIME type of an allowed attachment, `undefined` otherwise. */
export function attachmentMimeType(name: string): string | undefined {
  const ext = extension(name)
  return Object.hasOwn(ATTACHMENT_TYPES, ext) ? ATTACHMENT_TYPES[ext] : undefined
}

/**
 * Safe file name for an attachment: base name only, `[A-Za-z0-9._-]` characters,
 * no `..`, no leading dot. Returns `''` when nothing usable is left.
 */
export function sanitizeAttachmentName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  return base
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[.-]+/, '')
    .slice(-120)
}

export function slugify(title: string): string {
  return title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

/** Name of the git branch associated with a ticket: `ticket/42-slug`. */
export function ticketBranch(ticket: Pick<Ticket, 'id' | 'slug'>): string {
  return `ticket/${ticket.id}-${ticket.slug}`
}

/** PR/MR number extracted from its URL (`…/pull/87`, `…/merge_requests/12`). */
export function prNumber(url: string | undefined): number | undefined {
  const match = url?.match(/\/(?:pull|pulls|merge_requests)\/(\d+)/)
  return match ? Number(match[1]) : undefined
}

export interface Checkbox {
  text: string
  checked: boolean
}

/** Markdown checkboxes (`- [x] …`) of a ticket's body. */
export function ticketCheckboxes(body: string): Checkbox[] {
  return [...body.matchAll(/^\s*[-*] \[([ xX])\] (.+)$/gm)].map((m) => ({
    checked: m[1] !== ' ',
    text: m[2]!.trim(),
  }))
}
