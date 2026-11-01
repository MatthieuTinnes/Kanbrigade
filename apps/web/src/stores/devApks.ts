import type { DevApk } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '@/api/client'

/** APKs built by the dev agent in the tickets' worktrees (Android projects). */
export const useDevApksStore = defineStore('devApks', () => {
  /** Key `project:ticket`. */
  const apks = ref<Record<string, DevApk>>({})

  function forTicket(projectId: string, ticketId: number): DevApk | undefined {
    return apks.value[`${projectId}:${ticketId}`]
  }

  async function load(projectId?: string) {
    for (const apk of await api.devApks(projectId)) upsert(apk)
  }

  function upsert(apk: DevApk) {
    apks.value[`${apk.projectId}:${apk.ticketId}`] = apk
  }

  function remove(projectId: string, ticketId: number) {
    delete apks.value[`${projectId}:${ticketId}`]
  }

  return { apks, forTicket, load, upsert, remove }
})
