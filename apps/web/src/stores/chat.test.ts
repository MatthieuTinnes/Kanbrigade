import type { ChatEvent, Conversation } from '@kanbrigade/shared'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { useChatStore } from './chat'

vi.mock('@/api/client', () => ({
  api: { conversationEvents: vi.fn(), sendChatMessage: vi.fn() },
}))

const entry = (id: number, text: string) =>
  ({ id, conversationId: 'c1', text }) as unknown as ChatEvent

const conversation = (status: string) =>
  ({ id: 'c1', projectId: 'p1', status, updatedAt: '' }) as unknown as Conversation

/** A promise the test resolves when it wants the response to arrive. */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

describe('chat store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.resetAllMocks()
  })

  it('keeps the entries received while the thread loads for the first time', async () => {
    const store = useChatStore()
    const thread = deferred<ChatEvent[]>()
    vi.mocked(api.conversationEvents).mockReturnValue(thread.promise)

    const loading = store.loadEvents('c1')
    store.addEvent(entry(2, 'answer'))
    thread.resolve([entry(1, 'question')])
    await loading

    expect(store.events.c1?.map((e) => e.id)).toEqual([1, 2])
  })

  it('keeps the status an event brought before the answer to a message', async () => {
    const store = useChatStore()
    const sent = deferred<Conversation>()
    vi.mocked(api.sendChatMessage).mockReturnValue(sent.promise)

    const sending = store.send('c1', 'hello')
    // The agent answers before the HTTP response comes back.
    store.upsert(conversation('running'))
    store.upsert(conversation('idle'))
    sent.resolve(conversation('running'))
    await sending

    expect(store.conversations.c1?.status).toBe('idle')
  })
})
