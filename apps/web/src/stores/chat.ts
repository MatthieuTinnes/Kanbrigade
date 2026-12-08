import type {
  AnswerChatQuestionBody,
  ChatEvent,
  Conversation,
  Effort,
  HarnessId,
} from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { api } from '@/api/client'
import { Freshness } from '@/lib/freshness'

const PANEL_KEY = 'kanbrigade.chat.panel'
const ACTIVE_KEY = 'kanbrigade.chat.active'
const PAGE_PROJECT_KEY = 'kanbrigade.chat.project'
/** How long a ticket the agent just created or changed stands out on the board. */
const HIGHLIGHT_MS = 4000

function read<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key)
    return value === null ? fallback : (JSON.parse(value) as T)
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage unavailable (private browsing): not remembered.
  }
}

const ticketKey = (projectId: string, ticketId: number) => `${projectId}:${ticketId}`
const conversationKey = (conversation: Conversation) => conversation.id
const eventKey = (event: ChatEvent) => `${event.conversationId}:${event.id}`

export const useChatStore = defineStore('chat', () => {
  const conversations = ref<Record<string, Conversation>>({})
  /** Thread of the conversations opened (loaded on demand). */
  const events = ref<Record<string, ChatEvent[]>>({})
  /** Projects whose conversations are loaded. */
  const loaded = ref<Record<string, boolean>>({})
  /** The conversations of every project are loaded. */
  const allLoaded = ref(false)
  /** Side panel open, remembered in this browser. */
  const panelOpen = ref(read(PANEL_KEY, false))
  /** Conversation shown for each project, remembered in this browser. */
  const active = ref<Record<string, string>>(read(ACTIVE_KEY, {}))
  /** Project of the conversation shown on the chat page, remembered in this browser. */
  const pageProjectId = ref<string | undefined>(read(PAGE_PROJECT_KEY, undefined))
  /** Ticket to attach to the next message, asked for by « Discuter de ce ticket ». */
  const requestedTicket = ref<{ projectId: string; ticketId: number }>()
  /** Tickets the agent just created or changed: `projet:ticket` → time. */
  const highlighted = ref<Record<string, number>>({})
  /**
   * A response computed before a `conversation.*` event must not bring back the older state: one
   * for the conversations, one for the thread entries.
   */
  const conversationFreshness = new Freshness()
  const eventFreshness = new Freshness()
  /** Entries received while their thread loads for the first time, merged into it once loaded. */
  const arriving: Record<string, ChatEvent[]> = {}

  watch(panelOpen, (value) => write(PANEL_KEY, value))
  watch(active, (value) => write(ACTIVE_KEY, value), { deep: true })
  watch(pageProjectId, (value) => write(PAGE_PROJECT_KEY, value))

  /** Every project's conversations, the most recently active first. */
  const all = computed(() =>
    Object.values(conversations.value).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
  )
  /** Conversations whose agent is answering or waits for the user, whatever the project. */
  const running = computed(() => all.value.filter((c) => c.status === 'running'))
  const waiting = computed(() => all.value.filter((c) => c.status === 'waiting_input'))

  function forProject(projectId: string): Conversation[] {
    return Object.values(conversations.value)
      .filter((c) => c.projectId === projectId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  /** Conversation shown for the project: the one chosen last, else the most recent. */
  function current(projectId: string): Conversation | undefined {
    const id = active.value[projectId]
    const chosen = id ? conversations.value[id] : undefined
    return chosen?.projectId === projectId ? chosen : forProject(projectId)[0]
  }

  function select(projectId: string, id: string) {
    active.value[projectId] = id
  }

  /** Applies the conversations a request returned, but those an event changed since `mark`. */
  function setAll(list: Conversation[], mark: number) {
    for (const c of list) if (conversationFreshness.accept(c.id, mark)) set(c)
  }

  async function load(projectId: string) {
    const mark = conversationFreshness.mark()
    setAll(await api.listConversations(projectId), mark)
    loaded.value[projectId] = true
  }

  async function ensure(projectId: string) {
    if (!loaded.value[projectId] && !allLoaded.value) await load(projectId)
  }

  async function loadAll() {
    const mark = conversationFreshness.mark()
    setAll(await api.listAllConversations(), mark)
    allLoaded.value = true
  }

  async function ensureAll() {
    if (!allLoaded.value) await loadAll()
  }

  async function loadEvents(id: string) {
    const mark = eventFreshness.mark()
    const first = !events.value[id] && !arriving[id]
    if (first) arriving[id] = []
    try {
      const fetched = await api.conversationEvents(id)
      const current = events.value[id] ?? arriving[id] ?? []
      events.value[id] = eventFreshness.merge(current, fetched, eventKey, mark)
    } finally {
      if (first) delete arriving[id]
    }
  }

  /** Sends a request about a conversation and applies the conversation it returns. */
  function request(send: () => Promise<Conversation>) {
    return conversationFreshness.request(send, conversationKey, set)
  }

  async function create(projectId: string, agent?: HarnessId, model?: string, effort?: Effort) {
    const conversation = await request(() =>
      api.createConversation(projectId, {
        ...(agent && { agent }),
        ...(model && { model }),
        ...(effort && { effort }),
      }),
    )
    events.value[conversation.id] ??= []
    select(projectId, conversation.id)
    return conversation
  }

  /** Model of the next messages; empty: the harness default. */
  async function setModel(id: string, model: string) {
    await request(() => api.updateConversation(id, { model }))
  }

  /** Effort of the next messages; empty: the model's default. */
  async function setEffort(id: string, effort: Effort) {
    await request(() => api.updateConversation(id, { effort }))
  }

  async function rename(id: string, title: string) {
    await request(() => api.updateConversation(id, { title }))
  }

  async function setPinned(id: string, pinned: boolean) {
    await request(() => api.updateConversation(id, { pinned }))
  }

  /**
   * Conversations whose messages contain `query`, with the passage found: the project's, or
   * every project's.
   */
  function search(projectId: string | undefined, query: string) {
    return projectId ? api.searchConversations(projectId, query) : api.searchAllConversations(query)
  }

  /** Undoes the changes still standing, the most recent first, as the server requires. */
  async function undoAll(id: string, eventIds: number[]) {
    for (const eventId of [...eventIds].sort((a, b) => b - a)) await undo(id, eventId)
  }

  async function send(
    id: string,
    text: string,
    ticketIds: number[] = [],
    projectIds: string[] = [],
  ) {
    await request(() => api.sendChatMessage(id, { text, ticketIds, projectIds }))
  }

  async function cancel(id: string) {
    await request(() => api.cancelChat(id))
  }

  async function answer(id: string, eventId: number, body: AnswerChatQuestionBody) {
    await eventFreshness.request(
      () => api.answerChatQuestion(id, eventId, body),
      eventKey,
      setEvent,
    )
  }

  async function undo(id: string, eventId: number) {
    await eventFreshness.request(() => api.undoChatAction(id, eventId), eventKey, setEvent)
  }

  async function remove(id: string) {
    await api.deleteConversation(id)
    forget(id)
  }

  function openPanel(ticket?: { projectId: string; ticketId: number }) {
    requestedTicket.value = ticket
    panelOpen.value = true
  }

  function isHighlighted(projectId: string, ticketId: number): boolean {
    return ticketKey(projectId, ticketId) in highlighted.value
  }

  function upsert(conversation: Conversation) {
    conversationFreshness.touch(conversation.id)
    set(conversation)
  }

  function set(conversation: Conversation) {
    conversations.value[conversation.id] = conversation
  }

  /** New thread entry, or an entry updated (undone change, answered question). */
  function addEvent(event: ChatEvent) {
    eventFreshness.touch(eventKey(event))
    setEvent(event)
  }

  function setEvent(event: ChatEvent) {
    const thread = events.value[event.conversationId] ?? arriving[event.conversationId]
    if (thread) {
      const index = thread.findIndex((e) => e.id === event.id)
      if (index === -1) thread.push(event)
      else thread[index] = event
    }
    const projectId =
      event.ticket?.projectId ?? conversations.value[event.conversationId]?.projectId
    if (event.ticket && !event.ticket.undone && projectId) {
      const key = ticketKey(projectId, event.ticket.ticketId)
      const at = Date.now()
      highlighted.value[key] = at
      setTimeout(() => {
        if (highlighted.value[key] === at) delete highlighted.value[key]
      }, HIGHLIGHT_MS)
    }
  }

  function forget(id: string) {
    conversationFreshness.touch(id)
    delete conversations.value[id]
    delete events.value[id]
  }

  return {
    conversations,
    events,
    loaded,
    allLoaded,
    all,
    running,
    waiting,
    panelOpen,
    pageProjectId,
    requestedTicket,
    forProject,
    current,
    select,
    load,
    ensure,
    loadAll,
    ensureAll,
    loadEvents,
    create,
    setModel,
    setEffort,
    rename,
    setPinned,
    search,
    undoAll,
    send,
    cancel,
    answer,
    undo,
    remove,
    openPanel,
    isHighlighted,
    upsert,
    addEvent,
    forget,
  }
})
