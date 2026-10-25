import type { AgentRun, Review, RunEvent, StartRunBody } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'
import { isActive } from '@/lib/labels'

export const useRunsStore = defineStore('runs', () => {
  const runs = ref<Record<string, AgentRun>>({})
  /** Fil des exécutions ouvertes (chargé à la demande). */
  const events = ref<Record<string, RunEvent[]>>({})
  /** Reviews par ticket : clé `projet:ticket`. */
  const reviews = ref<Record<string, Review[]>>({})

  const all = computed(() =>
    Object.values(runs.value).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  )

  function forProject(projectId: string) {
    return all.value.filter((r) => r.projectId === projectId)
  }

  function forTicket(projectId: string, ticketId: number) {
    return all.value.filter((r) => r.projectId === projectId && r.ticketId === ticketId)
  }

  /** Dernière exécution du ticket (la plus récente). */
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

  /** Renvoie le ticket à l'agent dev avec des remarques de review. */
  async function rework(projectId: string, ticketId: number, comment: string) {
    const run = await api.reworkTicket(projectId, ticketId, { comment })
    upsert(run)
    return run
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
    rework,
    cancel,
    upsert,
    addEvent,
    addReview,
  }
})
