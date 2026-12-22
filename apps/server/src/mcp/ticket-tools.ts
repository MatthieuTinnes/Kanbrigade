import { readFile } from 'node:fs/promises'
import {
  columnTitle,
  type Locale,
  type Ticket,
  type TicketId,
  type Workflow,
} from '@kanbrigade/shared'
import type { ForgeService } from '../forges/forge-service.js'
import type { TicketService } from '../tickets/ticket-service.js'

/** Content of an attachment as an MCP tool returns it. */
export type AttachmentContent =
  { kind: 'image'; data: string; mimeType: string } | { kind: 'text'; text: string }

/** The board for the agent of an automation: its columns and their tickets, archived ones left out. */
export function ticketListText(
  workflow: Workflow,
  tickets: readonly Ticket[],
  locale: Locale,
): string {
  return workflow.columns
    .flatMap((column) => [
      `## ${columnTitle(column, locale)}`,
      ...tickets
        .filter((t) => t.status === column.id && !t.archivedAt)
        .sort((a, b) => a.position - b.position)
        .map((t) => `- #${t.id} ${t.title}${t.source ? ` (${t.source.url})` : ''}`),
    ])
    .join('\n')
}

/** Text of `get_ticket`, shared by the run and chat MCP servers. */
export async function ticketText(
  tickets: TicketService,
  forge: Pick<ForgeService, 'summary'>,
  projectId: string,
  ticket: Ticket,
): Promise<string> {
  return [
    `# #${ticket.id} ${ticket.title}`,
    `Status: ${ticket.status}`,
    ticket.branch && `Branch: ${ticket.branch}`,
    ticket.prUrl && `Pull request: ${ticket.prUrl}`,
    forge.summary(projectId, ticket.id),
    '',
    ticket.body || '(empty body)',
    ...(await attachmentLines(tickets, projectId, ticket)),
  ]
    .filter((line) => line !== undefined)
    .join('\n')
}

/** "Attachments" section of `get_ticket`: name, type, size and absolute path. */
async function attachmentLines(
  tickets: TicketService,
  projectId: string,
  ticket: Ticket,
): Promise<string[]> {
  if (!ticket.attachments.length) return []
  const lines = await Promise.all(
    ticket.attachments.map(async (a) => {
      const path = await tickets.attachmentPath(projectId, ticket.id, a.name)
      return `- ${a.name} (${a.kind === 'image' ? 'image' : 'text'}, ${a.mimeType}, ${formatSize(a.size)}): ${path ?? '?'}`
    }),
  )
  return [
    '',
    '## Attachments',
    ...lines,
    'The get_attachment tool (name, and id for another ticket) returns the content of an attachment.',
  ]
}

export async function attachmentContent(
  tickets: TicketService,
  projectId: string,
  ticketId: TicketId,
  name: string,
): Promise<AttachmentContent> {
  const { path, attachment } = await tickets.attachmentFile(projectId, ticketId, name)
  const data = await readFile(path)
  return attachment.kind === 'image'
    ? { kind: 'image', data: data.toString('base64'), mimeType: attachment.mimeType }
    : { kind: 'text', text: data.toString('utf8') }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
