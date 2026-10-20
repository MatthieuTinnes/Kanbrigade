import type { TicketForgeStatus } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'

/** PR, CI et APK des tickets, lus par le serveur dans l'API des forges. */
export const useForgeStore = defineStore('forge', () => {
  /** Clé `projet:ticket`. */
  const statuses = ref<Record<string, TicketForgeStatus>>({})

  const all = computed(() => Object.values(statuses.value))

  function forTicket(projectId: string, ticketId: number): TicketForgeStatus | undefined {
    return statuses.value[`${projectId}:${ticketId}`]
  }

  async function load(projectId?: string) {
    for (const status of await api.forgeStatuses(projectId)) upsert(status)
  }

  async function refresh(projectId: string, ticketId: number) {
    upsert(await api.refreshForge(projectId, ticketId))
  }

  function upsert(status: TicketForgeStatus) {
    statuses.value[`${status.projectId}:${status.ticketId}`] = status
  }

  function remove(projectId: string, ticketId: number) {
    delete statuses.value[`${projectId}:${ticketId}`]
  }

  return { statuses, all, forTicket, load, refresh, upsert, remove }
})
