import type { AgentRun, Review, RunEvent, StartRunBody, TransitionBody } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'
import { isActive } from '@/lib/labels'
import { useTicketsStore } from './tickets'

export const useRunsStore = defineStore('runs', () => {
  const runs = ref<Record<string, AgentRun>>({})
  /** Threads of the open runs (loaded on demand). */
  const events = ref<Record<string, RunEvent[]>>({})
  /** Reviews per ticket: key `project:ticket`. */
  const reviews = ref<Record<string, Review[]>>({})

  const all = computed(() =>
    Object.values(runs.value).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  )

  function forProject(projectId: string) {
    return all.value.filter((r) => r.projectId === projectId)
  }

  function forTicket(projectId: string, ticketId: number) {
    return all.value.filter(
      (r) =>
        r.projectId === projectId && r.subject.kind === 'ticket' && r.subject.ticketId === ticketId,
    )
  }

  /** Latest run of the ticket (the most recent one). */
  function latest(projectId: string, ticketId: number): AgentRun | undefined {
    return forTicket(projectId, ticketId)[0]
  }

  const activeCount = computed(() => all.value.filter((r) => r.status === 'running').length)

  async function load(projectId?: string) {
    for (const run of await api.listRuns({ projectId })) runs.value[run.id] = run
  }

  async function loadOne(id: string) {
    upsert(await api.getRun(id))
  }

  async function loadEvents(id: string) {
    events.value[id] = await api.runEvents(id)
  }

  async function loadReviews(projectId: string, ticketId: number) {
    reviews.value[`${projectId}:${ticketId}`] = await api.ticketReviews(projectId, ticketId)
  }

  function reviewsFor(projectId: string, ticketId: number): Review[] | undefined {
    return reviews.value[`${projectId}:${ticketId}`]
  }

  async function start(projectId: string, ticketId: number, body: StartRunBody) {
    const run = await api.startRun(projectId, ticketId, body)
    upsert(run)
    return run
  }

  /** Moves the ticket to a column, launching or relaunching its agent. */
  async function transition(projectId: string, ticketId: number, body: TransitionBody) {
    const result = await api.transitionTicket(projectId, ticketId, body)
    useTicketsStore().upsert(projectId, result.ticket)
    if (result.run) upsert(result.run)
    return result
  }

  async function cancel(id: string) {
    upsert(await api.cancelRun(id))
  }

  function upsert(run: AgentRun) {
    runs.value[run.id] = run
  }

  function addEvent(event: RunEvent) {
    const list = events.value[event.runId]
    if (list && !list.some((e) => e.id === event.id)) list.push(event)
  }

  function addReview(review: Review) {
    // A review without a ticket shows on the execution of its automation.
    if (review.subject.kind !== 'ticket') return
    const key = `${review.projectId}:${review.ticketId}`
    const list = (reviews.value[key] ?? []).filter((r) => r.runId !== review.runId)
    reviews.value[key] = [review, ...list]
  }

  return {
    runs,
    events,
    all,
    activeCount,
    forProject,
    forTicket,
    latest,
    isActive,
    load,
    loadOne,
    loadEvents,
    loadReviews,
    reviewsFor,
    start,
    transition,
    cancel,
    upsert,
    addEvent,
    addReview,
  }
})
