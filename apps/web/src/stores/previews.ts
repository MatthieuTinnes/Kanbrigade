import type { Preview } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '@/api/client'

/** Tickets' apps running on the server, shown by the server's browser. */
export const usePreviewsStore = defineStore('previews', () => {
  /** Key `project:ticket`; a stopped preview is not kept. */
  const previews = ref<Record<string, Preview>>({})

  function forTicket(projectId: string, ticketId: number): Preview | undefined {
    return previews.value[`${projectId}:${ticketId}`]
  }

  async function load() {
    const list = await api.listPreviews()
    previews.value = Object.fromEntries(list.map((p) => [`${p.projectId}:${p.ticketId}`, p]))
  }

  function upsert(preview: Preview) {
    if (preview.status === 'stopped') remove(preview.projectId, preview.ticketId)
    else previews.value[`${preview.projectId}:${preview.ticketId}`] = preview
  }

  function remove(projectId: string, ticketId: number) {
    delete previews.value[`${projectId}:${ticketId}`]
  }

  async function start(projectId: string, ticketId: number) {
    upsert(await api.startPreview(projectId, ticketId))
  }

  async function stop(projectId: string, ticketId: number) {
    upsert(await api.stopPreview(projectId, ticketId))
  }

  return { previews, forTicket, load, upsert, remove, start, stop }
})
