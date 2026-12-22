import type { AgentQuestion, AnswerQuestionBody } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'
import { Freshness } from '@/lib/freshness'

export const useQuestionsStore = defineStore('questions', () => {
  /** Unanswered questions, from oldest to newest. */
  const pending = ref<AgentQuestion[]>([])
  /** A list fetched before an `agent.question` or `question.answered` event must not undo it. */
  const freshness = new Freshness()

  const count = computed(() => pending.value.length)

  function forProject(projectId: string) {
    return pending.value.filter((q) => q.projectId === projectId)
  }

  function forTicket(projectId: string, ticketId: number) {
    return pending.value.find(
      (q) =>
        q.projectId === projectId && q.subject.kind === 'ticket' && q.subject.ticketId === ticketId,
    )
  }

  async function load() {
    const mark = freshness.mark()
    const list = await api.pendingQuestions()
    pending.value = freshness.merge(pending.value, list, (q) => q.id, mark)
  }

  async function answer(id: string, body: AnswerQuestionBody) {
    const question = await api.answerQuestion(id, body)
    resolve(question)
    return question
  }

  function add(question: AgentQuestion) {
    freshness.touch(question.id)
    if (!pending.value.some((q) => q.id === question.id)) pending.value.push(question)
  }

  function resolve(question: AgentQuestion) {
    freshness.touch(question.id)
    pending.value = pending.value.filter((q) => q.id !== question.id)
  }

  return { pending, count, forProject, forTicket, load, answer, add, resolve }
})
