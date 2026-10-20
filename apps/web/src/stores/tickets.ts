import type { ColumnId, ServerEvent, Ticket } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'

export const useTicketsStore = defineStore('tickets', () => {
  const tickets = ref<Ticket[]>([])
  const loading = ref(false)

  const byColumn = computed(() => {
    const columns = new Map<ColumnId, Ticket[]>()
    for (const ticket of [...tickets.value].sort((a, b) => a.position - b.position)) {
      columns.set(ticket.status, [...(columns.get(ticket.status) ?? []), ticket])
    }
    return columns
  })

  async function fetchAll() {
    loading.value = true
    try {
      tickets.value = await api.listTickets()
    } finally {
      loading.value = false
    }
  }

  async function create(title: string, status: ColumnId = 'backlog') {
    upsert(await api.createTicket({ title, status }))
  }

  /** Déplace un ticket dans une colonne, à l'index donné. */
  async function move(id: number, status: ColumnId, index: number) {
    const siblings = (byColumn.value.get(status) ?? []).filter((t) => t.id !== id)
    const before = siblings[index - 1]?.position
    const after = siblings[index]?.position
    const position =
      before === undefined
        ? (after ?? 1) - 1
        : after === undefined
          ? before + 1
          : (before + after) / 2
    const ticket = tickets.value.find((t) => t.id === id)
    if (ticket) Object.assign(ticket, { status, position })
    upsert(await api.updateTicket(id, { status, position }))
  }

  function upsert(ticket: Ticket) {
    const index = tickets.value.findIndex((t) => t.id === ticket.id)
    if (index === -1) tickets.value.push(ticket)
    else tickets.value[index] = ticket
  }

  function applyEvent(event: ServerEvent) {
    if (event.type === 'ticket.created' || event.type === 'ticket.updated') upsert(event.ticket)
    if (event.type === 'ticket.deleted') {
      tickets.value = tickets.value.filter((t) => t.id !== event.ticketId)
    }
  }

  return { tickets, loading, byColumn, fetchAll, create, move, applyEvent }
})
