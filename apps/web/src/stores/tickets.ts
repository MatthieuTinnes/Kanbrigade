import type { ColumnId, CreateTicketBody, Ticket, UpdateTicketBody } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '@/api/client'
import { attachmentError, replaceAttachmentLinks } from '@/lib/attachments'

/** What was typed in the quick dialog, handed over to the full-page form. */
export interface TicketDraft {
  projectId: string
  title: string
  body: string
  status: ColumnId
}

/** A file attached before its ticket exists, with its local preview URL (`blob:`). */
export interface PendingAttachment {
  file: File
  previewUrl: string
}

export const useTicketsStore = defineStore('tickets', () => {
  /** Tickets par projet. */
  const byProject = ref<Record<string, Ticket[]>>({})
  /** Draft of the quick dialog, read then cleared by the creation page. */
  const draft = ref<TicketDraft>()
  /** Error of a creation that went only partway, shown on the ticket page it lands on. */
  const creationError = ref<{ projectId: string; id: number; message: string }>()

  function list(projectId: string): Ticket[] {
    return byProject.value[projectId] ?? []
  }

  function find(projectId: string, id: number): Ticket | undefined {
    return list(projectId).find((t) => t.id === id)
  }

  /** Tickets d'une colonne, dans l'ordre. */
  function column(projectId: string, status: ColumnId): Ticket[] {
    return list(projectId)
      .filter((t) => t.status === status)
      .sort((a, b) => a.position - b.position)
  }

  async function load(projectId: string) {
    byProject.value[projectId] = await api.listTickets(projectId)
  }

  async function loadOne(projectId: string, id: number) {
    upsert(projectId, await api.getTicket(projectId, id))
  }

  async function create(projectId: string, body: CreateTicketBody) {
    const ticket = await api.createTicket(projectId, body)
    upsert(projectId, ticket)
    return ticket
  }

  async function update(projectId: string, id: number, patch: UpdateTicketBody) {
    const ticket = await api.updateTicket(projectId, id, patch)
    upsert(projectId, ticket)
    return ticket
  }

  /** Déplace un ticket dans une colonne, à l'index donné. */
  async function move(projectId: string, id: number, status: ColumnId, index: number) {
    const siblings = column(projectId, status).filter((t) => t.id !== id)
    const before = siblings[index - 1]?.position
    const after = siblings[index]?.position
    const position =
      before === undefined
        ? (after ?? 1) - 1
        : after === undefined
          ? before + 1
          : (before + after) / 2
    const ticket = find(projectId, id)
    if (ticket) Object.assign(ticket, { status, position })
    try {
      await update(projectId, id, { status, position })
    } catch (error) {
      await load(projectId)
      throw error
    }
  }

  /** Checks the files before sending them; returns the attachments under their final names. */
  async function addAttachments(projectId: string, id: number, files: File[]) {
    const refused = files.map(attachmentError).find(Boolean)
    if (refused) throw new Error(refused)
    const added = await api.uploadAttachments(projectId, id, files)
    await loadOne(projectId, id)
    return added
  }

  /**
   * Creates a ticket with files attached up front. With attachments, the ticket starts in Backlog
   * and only reaches its column once they are uploaded and linked, so an auto-started agent sees
   * them on its first read. A failure after the creation does not throw (the ticket exists): it is
   * kept in `creationError`.
   */
  async function createWithAttachments(
    projectId: string,
    body: CreateTicketBody,
    pending: PendingAttachment[],
  ): Promise<Ticket> {
    const status = body.status ?? 'backlog'
    if (!pending.length) return create(projectId, body)
    const ticket = await create(projectId, { ...body, status: 'backlog' })
    const fail = (message: string) => {
      creationError.value = { projectId, id: ticket.id, message }
      return ticket
    }

    let added
    try {
      added = await addAttachments(
        projectId,
        ticket.id,
        pending.map((p) => p.file),
      )
    } catch (e) {
      return fail(
        `Ticket créé en Backlog, mais les pièces jointes n’ont pas été envoyées : ${(e as Error).message}`,
      )
    }

    // The upload answers in the order of the files sent.
    const text = replaceAttachmentLinks(
      ticket.body,
      pending.map((p, i) => {
        const finalName = added[i]?.name ?? p.file.name
        return {
          name: p.file.name,
          previewUrl: p.previewUrl,
          finalName,
          url: api.attachmentUrl(projectId, ticket.id, finalName),
        }
      }),
    )
    try {
      if (text !== ticket.body) await update(projectId, ticket.id, { body: text })
    } catch (e) {
      return fail(
        `Ticket créé en Backlog avec ses pièces jointes, mais les liens de la description n’ont pas été mis à jour : ${(e as Error).message}`,
      )
    }

    if (status === 'backlog') return ticket
    try {
      await move(projectId, ticket.id, status, column(projectId, status).length)
    } catch (e) {
      return fail(
        `Ticket créé avec ses pièces jointes, mais resté en Backlog : ${(e as Error).message}`,
      )
    }
    return find(projectId, ticket.id) ?? ticket
  }

  /** Returns, then forgets, the error of the creation of this ticket. */
  function takeCreationError(projectId: string, id: number): string | undefined {
    const pending = creationError.value
    if (pending?.projectId !== projectId || pending.id !== id) return undefined
    creationError.value = undefined
    return pending.message
  }

  async function deleteAttachment(projectId: string, id: number, name: string) {
    await api.deleteAttachment(projectId, id, name)
    await loadOne(projectId, id)
  }

  function upsert(projectId: string, ticket: Ticket) {
    const tickets = (byProject.value[projectId] ??= [])
    const index = tickets.findIndex((t) => t.id === ticket.id)
    if (index === -1) tickets.push(ticket)
    else tickets[index] = ticket
  }

  function remove(projectId: string, id: number) {
    byProject.value[projectId] = list(projectId).filter((t) => t.id !== id)
  }

  /** Oublie les tickets d'un projet supprimé. */
  function forget(projectId: string) {
    delete byProject.value[projectId]
  }

  return {
    byProject,
    draft,
    list,
    find,
    column,
    load,
    loadOne,
    create,
    update,
    move,
    addAttachments,
    createWithAttachments,
    takeCreationError,
    deleteAttachment,
    upsert,
    remove,
    forget,
  }
})
