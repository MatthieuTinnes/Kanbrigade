import type { TicketMeta } from '@kanbrigade/shared'

export interface FrontmatterLine {
  key: keyof TicketMeta
  /** Value as written in the file (quoted when YAML needs it). */
  value: string
  kind: 'string' | 'number'
}

/** Scalar fields in the order the server writes them (`TicketMeta`); `source` is a mapping. */
const KEYS: Exclude<keyof TicketMeta, 'source'>[] = [
  'id',
  'title',
  'status',
  'position',
  'branch',
  'prUrl',
  'createdAt',
  'updatedAt',
  'doneAt',
  'archivedAt',
]

/** Would a plain YAML scalar be read back as something else than this string? */
function needsQuotes(text: string): boolean {
  return (
    text === '' ||
    /^[\s\-?:,[\]{}#&*!|>'"%@`]/.test(text) ||
    /\s$/.test(text) ||
    /[:\n\t]|\s#/.test(text) ||
    /^(true|false|null|yes|no|on|off|y|n|~)$/i.test(text) ||
    /^[-+]?(\d[\d_]*)?\.?\d+([eE][-+]?\d+)?$/.test(text) ||
    /^0[xob]/i.test(text)
  )
}

/** Mirrors how the server's YAML writer (js-yaml) quotes a string: single quotes, `''` inside. */
function yamlString(text: string): string {
  return needsQuotes(text) ? `'${text.replaceAll("'", "''")}'` : text
}

/** The ticket's frontmatter lines, as in its markdown file: cleared optional fields are absent. */
export function frontmatterLines(ticket: TicketMeta): FrontmatterLine[] {
  const lines: FrontmatterLine[] = []
  for (const key of KEYS) {
    const value = ticket[key]
    if (value === undefined) continue
    lines.push(
      typeof value === 'number'
        ? { key, value: String(value), kind: 'number' }
        : { key, value: yamlString(value), kind: 'string' },
    )
  }
  return lines
}

/** The frontmatter block, delimiters included. */
export function frontmatterText(ticket: TicketMeta): string {
  const body = frontmatterLines(ticket).map((line) => `${line.key}: ${line.value}`)
  return ['---', ...body, '---'].join('\n')
}
