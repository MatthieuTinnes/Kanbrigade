import type { ColumnId, CreateTicketBody, Ticket, UpdateTicketBody } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '@/api/client'
import { attachmentError } from '@/lib/attachments'

export const useTicketsStore = defineStore('tickets', () => {
  /** Tickets par projet. */
  const byProject = ref<Record<string, Ticket[]>>({})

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
    list,
    find,
    column,
    load,
    loadOne,
    create,
    update,
    move,
    addAttachments,
    deleteAttachment,
    upsert,
    remove,
    forget,
  }
})
