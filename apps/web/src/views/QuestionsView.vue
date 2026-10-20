<script setup lang="ts">
import { AGENT_LABELS, ROLE_LABELS } from '@kanbrigade/shared'
import { computed, onMounted } from 'vue'
import QuestionForm from '@/components/QuestionForm.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import { useNow } from '@/composables/useNow'
import { timeAgo } from '@/lib/format'
import { useQuestionsStore } from '@/stores/questions'
import { useRunsStore } from '@/stores/runs'

const isMobile = useIsMobile()
const now = useNow()
const questions = useQuestionsStore()
const runs = useRunsStore()

onMounted(() => {
  void questions.load()
  void runs.load()
})

/** Activité récente : exécutions terminées. */
const recent = computed(() => runs.all.filter((r) => r.finishedAt).slice(0, 6))
</script>

<template>
  <div>
    <header class="page-header">
      <h1>Questions</h1>
    </header>
    <div class="body">
      <p v-if="!questions.pending.length" class="card empty">
        Aucun agent n’attend de réponse. Les questions apparaissent ici, sur le tableau et en
        notification.
      </p>
      <article v-for="question in questions.pending" :key="question.id" class="item">
        <div class="item-head">
          <span>
            <RouterLink :to="{ name: 'run', params: { runId: question.runId } }" class="mono">
              #{{ question.ticketId }}
            </RouterLink>
            · agent {{ ROLE_LABELS[question.role].toLowerCase() }} ·
            {{ AGENT_LABELS[question.agent] }}
          </span>
          <span>{{ timeAgo(question.createdAt, now) }}</span>
        </div>
        <div class="item-title">{{ question.ticketTitle }}</div>
        <QuestionForm :question="question" :compact="isMobile" />
      </article>

      <h2 v-if="recent.length" class="section-title">Récemment</h2>
      <RouterLink
        v-for="run in recent"
        :key="run.id"
        :to="{ name: 'run', params: { runId: run.id } }"
        class="card recent"
      >
        <span class="small">
          <span class="mono">#{{ run.ticketId }}</span> · {{ ROLE_LABELS[run.role] }} ·
          {{ AGENT_LABELS[run.agent] }} · {{ timeAgo(run.finishedAt, now) }}
        </span>
        <span class="recent-text">{{ run.result }}</span>
      </RouterLink>
    </div>
  </div>
</template>

<style scoped>
.body {
  padding: 24px 32px 40px;
  max-width: 860px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.item {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.item-head {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
  color: var(--subtle);
}
.item-title {
  font-size: 15px;
  font-weight: 600;
}
.recent {
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--text);
  text-decoration: none;
}
.small {
  font-size: 12px;
  color: var(--subtle);
}
.recent-text {
  font-size: 14px;
  font-weight: 500;
}
@media (max-width: 720px) {
  .body {
    padding: 16px;
  }
}
</style>
