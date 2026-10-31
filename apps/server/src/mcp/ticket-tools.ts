import { readFile } from 'node:fs/promises'
import type { Ticket, TicketId } from '@kanbrigade/shared'
import type { ForgeService } from '../forges/forge-service.js'
import type { TicketService } from '../tickets/ticket-service.js'

/** Content of an attachment as an MCP tool returns it. */
export type AttachmentContent =
  { kind: 'image'; data: string; mimeType: string } | { kind: 'text'; text: string }

/** Text of `get_ticket`, shared by the run and chat MCP servers. */
export async function ticketText(
  tickets: TicketService,
  forge: Pick<ForgeService, 'summary'>,
  projectId: string,
  ticket: Ticket,
): Promise<string> {
  return [
    `# #${ticket.id} ${ticket.title}`,
    `Statut : ${ticket.status}`,
    ticket.branch && `Branche : ${ticket.branch}`,
    ticket.prUrl && `Pull request : ${ticket.prUrl}`,
    forge.summary(projectId, ticket.id),
    '',
    ticket.body || '(corps vide)',
    ...(await attachmentLines(tickets, projectId, ticket)),
  ]
    .filter((line) => line !== undefined)
    .join('\n')
}

/** "Pièces jointes" section of `get_ticket`: name, type, size and absolute path. */
async function attachmentLines(
  tickets: TicketService,
  projectId: string,
  ticket: Ticket,
): Promise<string[]> {
  if (!ticket.attachments.length) return []
  const lines = await Promise.all(
    ticket.attachments.map(async (a) => {
      const path = await tickets.attachmentPath(projectId, ticket.id, a.name)
      return `- ${a.name} (${a.kind === 'image' ? 'image' : 'texte'}, ${a.mimeType}, ${formatSize(a.size)}) : ${path ?? '?'}`
    }),
  )
  return [
    '',
    '## Pièces jointes',
    ...lines,
    "L'outil get_attachment (name, et id pour un autre ticket) renvoie le contenu d'une pièce jointe.",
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
  if (bytes < 1024) return `${bytes} o`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`
  return `${(bytes / 1024 / 1024).toFixed(1)} Mo`
}
