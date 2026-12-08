import type { Preview } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '@/api/client'
import { Freshness } from '@/lib/freshness'

const previewKey = (p: Preview) => `${p.projectId}:${p.ticketId}`

/** Tickets' apps running on the server, shown by the server's browser. */
export const usePreviewsStore = defineStore('previews', () => {
  /** Key `project:ticket`; a stopped preview is not kept. */
  const previews = ref<Record<string, Preview>>({})
  /** A response computed before a `preview.updated` event must not bring back the older state. */
  const freshness = new Freshness()

  function forTicket(projectId: string, ticketId: number): Preview | undefined {
    return previews.value[`${projectId}:${ticketId}`]
  }

  async function load() {
    const mark = freshness.mark()
    const list = await api.listPreviews()
    const merged = freshness.merge(Object.values(previews.value), list, previewKey, mark)
    previews.value = Object.fromEntries(merged.map((p) => [previewKey(p), p]))
  }

  function upsert(preview: Preview) {
    freshness.touch(previewKey(preview))
    set(preview)
  }

  function set(preview: Preview) {
    if (preview.status === 'stopped') delete previews.value[previewKey(preview)]
    else previews.value[previewKey(preview)] = preview
  }

  function remove(projectId: string, ticketId: number) {
    freshness.touch(`${projectId}:${ticketId}`)
    delete previews.value[`${projectId}:${ticketId}`]
  }

  async function start(projectId: string, ticketId: number) {
    await freshness.request(() => api.startPreview(projectId, ticketId), previewKey, set)
  }

  async function stop(projectId: string, ticketId: number) {
    await freshness.request(() => api.stopPreview(projectId, ticketId), previewKey, set)
  }

  return { previews, forTicket, load, upsert, remove, start, stop }
})
