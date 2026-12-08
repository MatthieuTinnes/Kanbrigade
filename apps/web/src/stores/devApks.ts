import type { DevApk } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '@/api/client'
import { Freshness } from '@/lib/freshness'

const apkKey = (apk: DevApk) => `${apk.projectId}:${apk.ticketId}`

/** APKs built by the dev agent in the tickets' worktrees (Android projects). */
export const useDevApksStore = defineStore('devApks', () => {
  /** Key `project:ticket`. */
  const apks = ref<Record<string, DevApk>>({})
  /** A response computed before a `devApk.updated` event must not bring back the older state. */
  const freshness = new Freshness()

  function forTicket(projectId: string, ticketId: number): DevApk | undefined {
    return apks.value[`${projectId}:${ticketId}`]
  }

  async function load(projectId?: string) {
    const mark = freshness.mark()
    for (const apk of await api.devApks(projectId)) {
      if (freshness.accept(apkKey(apk), mark)) set(apk)
    }
  }

  function upsert(apk: DevApk) {
    freshness.touch(apkKey(apk))
    set(apk)
  }

  function set(apk: DevApk) {
    apks.value[apkKey(apk)] = apk
  }

  function remove(projectId: string, ticketId: number) {
    freshness.touch(`${projectId}:${ticketId}`)
    delete apks.value[`${projectId}:${ticketId}`]
  }

  return { apks, forTicket, load, upsert, remove }
})
