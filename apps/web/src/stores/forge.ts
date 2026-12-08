import type { TicketForgeStatus } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'
import { Freshness } from '@/lib/freshness'

const statusKey = (status: TicketForgeStatus) => `${status.projectId}:${status.ticketId}`

/** PRs, CI and APKs of the tickets, read by the server from the forges' API. */
export const useForgeStore = defineStore('forge', () => {
  /** Key `project:ticket`. */
  const statuses = ref<Record<string, TicketForgeStatus>>({})
  /** A response computed before a `forge.updated` event must not bring back the older state. */
  const freshness = new Freshness()

  const all = computed(() => Object.values(statuses.value))

  function forTicket(projectId: string, ticketId: number): TicketForgeStatus | undefined {
    return statuses.value[`${projectId}:${ticketId}`]
  }

  async function load(projectId?: string) {
    const mark = freshness.mark()
    for (const status of await api.forgeStatuses(projectId)) {
      if (freshness.accept(statusKey(status), mark)) set(status)
    }
  }

  async function refresh(projectId: string, ticketId: number) {
    await freshness.request(() => api.refreshForge(projectId, ticketId), statusKey, set)
  }

  function upsert(status: TicketForgeStatus) {
    freshness.touch(statusKey(status))
    set(status)
  }

  function set(status: TicketForgeStatus) {
    statuses.value[statusKey(status)] = status
  }

  function remove(projectId: string, ticketId: number) {
    freshness.touch(`${projectId}:${ticketId}`)
    delete statuses.value[`${projectId}:${ticketId}`]
  }

  return { statuses, all, forTicket, load, refresh, upsert, remove }
})
