import {
  boardColumn,
  DEFAULT_WORKFLOW,
  type ColumnId,
  type CreateTicketBody,
  type Ticket,
  type UpdateTicketBody,
} from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '@/api/client'
import { t } from '@/i18n'
import { Freshness } from '@/lib/freshness'
import { attachmentError, replaceAttachmentLinks } from '@/lib/attachments'
import { useProjectsStore } from './projects'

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

const ticketKey = (projectId: string, id: number) => `${projectId}:${id}`

export const useTicketsStore = defineStore('tickets', () => {
  /** Tickets per project. */
  const byProject = ref<Record<string, Ticket[]>>({})
  /** Draft of the quick dialog, read then cleared by the creation page. */
  const draft = ref<TicketDraft>()
  /** Error of a creation that went only partway, shown on the ticket page it lands on. */
  const creationError = ref<{ projectId: string; id: number; message: string }>()
  /** A response computed before a `ticket.*` event must not bring back the older state. */
  const freshness = new Freshness()

  function list(projectId: string): Ticket[] {
    return byProject.value[projectId] ?? []
  }

  function find(projectId: string, id: number): Ticket | undefined {
    return list(projectId).find((t) => t.id === id)
  }

  /** Tickets of the board (archived ones left out). */
  function board(projectId: string): Ticket[] {
    return list(projectId).filter((t) => !t.archivedAt)
  }

  function workflow(projectId: string) {
    return useProjectsStore().byId(projectId)?.workflow ?? DEFAULT_WORKFLOW
  }

  /**
   * Tickets of a column, in order (archived ones left out). A ticket whose column left the
   * workflow shows in the entry column.
   */
  function column(projectId: string, status: ColumnId): Ticket[] {
    const current = workflow(projectId)
    return board(projectId)
      .filter((t) => boardColumn(current, t.status) === status)
      .sort((a, b) => a.position - b.position)
  }

  /** Archived tickets, the latest archived first. */
  function archived(projectId: string): Ticket[] {
    return list(projectId)
      .filter((t) => t.archivedAt)
      .sort((a, b) => b.archivedAt!.localeCompare(a.archivedAt!))
  }

  /**
   * Sends a request about a ticket and applies the ticket it returns, unless an event changed it
   * in the meantime.
   */
  function request(projectId: string, send: () => Promise<Ticket>) {
    return freshness.request(
      send,
      (ticket) => ticketKey(projectId, ticket.id),
      (ticket) => set(projectId, ticket),
    )
  }

  async function archive(projectId: string, id: number) {
    await request(projectId, () => api.archiveTicket(projectId, id))
  }

  async function unarchive(projectId: string, id: number) {
    await request(projectId, () => api.unarchiveTicket(projectId, id))
  }

  async function load(projectId: string) {
    const mark = freshness.mark()
    const fetched = await api.listTickets(projectId)
    byProject.value[projectId] = freshness.merge(
      list(projectId),
      fetched,
      (ticket) => ticketKey(projectId, ticket.id),
      mark,
    )
  }

  async function loadOne(projectId: string, id: number) {
    await request(projectId, () => api.getTicket(projectId, id))
  }

  function create(projectId: string, body: CreateTicketBody) {
    return request(projectId, () => api.createTicket(projectId, body))
  }

  function update(projectId: string, id: number, patch: UpdateTicketBody) {
    return request(projectId, () => api.updateTicket(projectId, id, patch))
  }

  /** Moves a ticket to a column, at the given index. */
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
   * Creates a ticket with files attached up front. With attachments, the ticket starts in the
   * entry column and only reaches its column once they are uploaded and linked, so an auto-started agent sees
   * them on its first read. A failure after the creation does not throw (the ticket exists): it is
   * kept in `creationError`.
   */
  async function createWithAttachments(
    projectId: string,
    body: CreateTicketBody,
    pending: PendingAttachment[],
  ): Promise<Ticket> {
    const entry = workflow(projectId).entry
    const status = body.status ?? entry
    if (!pending.length) return create(projectId, body)
    const ticket = await create(projectId, { ...body, status: entry })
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
      return fail(t('ticketsStore.attachmentsFailed', { error: (e as Error).message }))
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
      return fail(t('ticketsStore.linksFailed', { error: (e as Error).message }))
    }

    if (status === entry) return ticket
    try {
      await move(projectId, ticket.id, status, column(projectId, status).length)
    } catch (e) {
      return fail(t('ticketsStore.moveFailed', { error: (e as Error).message }))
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
    freshness.touch(ticketKey(projectId, ticket.id))
    set(projectId, ticket)
  }

  function set(projectId: string, ticket: Ticket) {
    const tickets = (byProject.value[projectId] ??= [])
    const index = tickets.findIndex((t) => t.id === ticket.id)
    if (index === -1) tickets.push(ticket)
    else tickets[index] = ticket
  }

  function remove(projectId: string, id: number) {
    freshness.touch(ticketKey(projectId, id))
    byProject.value[projectId] = list(projectId).filter((t) => t.id !== id)
  }

  /** Forgets the tickets of a deleted project. */
  function forget(projectId: string) {
    delete byProject.value[projectId]
  }

  return {
    byProject,
    draft,
    list,
    find,
    board,
    column,
    archived,
    archive,
    unarchive,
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
