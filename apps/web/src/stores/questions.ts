import type { AgentQuestion, AnswerQuestionBody } from '@kanbrigade/shared'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/api/client'

export const useQuestionsStore = defineStore('questions', () => {
  /** Questions sans réponse, de la plus ancienne à la plus récente. */
  const pending = ref<AgentQuestion[]>([])

  const count = computed(() => pending.value.length)

  function forProject(projectId: string) {
    return pending.value.filter((q) => q.projectId === projectId)
  }

  function forTicket(projectId: string, ticketId: number) {
    return pending.value.find((q) => q.projectId === projectId && q.ticketId === ticketId)
  }

  async function load() {
    pending.value = await api.pendingQuestions()
  }

  async function answer(id: string, body: AnswerQuestionBody) {
    const question = await api.answerQuestion(id, body)
    resolve(question)
    return question
  }

  function add(question: AgentQuestion) {
    if (!pending.value.some((q) => q.id === question.id)) pending.value.push(question)
  }

  function resolve(question: AgentQuestion) {
    pending.value = pending.value.filter((q) => q.id !== question.id)
  }

  return { pending, count, forProject, forTicket, load, answer, add, resolve }
})
