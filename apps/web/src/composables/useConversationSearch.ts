import type { ConversationMatch } from '@kanbrigade/shared'
import { onScopeDispose, ref, watch, type Ref } from 'vue'
import { useChatStore } from '@/stores/chat'

const DELAY_MS = 250

/**
 * Conversations whose messages contain `query`, searched on the server once the user pauses: the
 * project's, or every project's when `projectId` is undefined.
 */
export function useConversationSearch(projectId: Ref<string | undefined>, query: Ref<string>) {
  const chat = useChatStore()
  const matches = ref<ConversationMatch[]>([])
  let timer: ReturnType<typeof setTimeout> | undefined
  let latest = 0

  watch([projectId, query], ([project, value]) => {
    clearTimeout(timer)
    const q = value.trim()
    const call = ++latest
    if (q.length < 2) {
      matches.value = []
      return
    }
    timer = setTimeout(async () => {
      try {
        const found = await chat.search(project, q)
        if (call === latest) matches.value = found
      } catch {
        // The titles are still searched.
        if (call === latest) matches.value = []
      }
    }, DELAY_MS)
  })
  onScopeDispose(() => clearTimeout(timer))

  return matches
}
