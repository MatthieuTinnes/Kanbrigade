<script setup lang="ts">
import type { AgentQuestion } from '@kanbrigade/shared'
import { computed } from 'vue'
import { subjectRef } from '@/lib/labels'

const props = defineProps<{ questions: AgentQuestion[] }>()

const summary = computed(() =>
  props.questions.map((q) => `${subjectRef(q.subject)} ${q.ticketTitle}`).join(' · '),
)
</script>

<template>
  <section v-if="questions.length" :aria-label="$t('questionBanner.label')" class="banner">
    <span class="title">
      <span class="dot" aria-hidden="true"></span>
      {{ $t('questionBanner.waiting', questions.length) }}
    </span>
    <span class="summary">{{ summary }}</span>
    <span class="spacer"></span>
    <RouterLink :to="{ name: 'run', params: { runId: questions[0]!.runId } }" class="answer">
      {{ $t('questionBanner.answer') }}
    </RouterLink>
  </section>
</template>

<style scoped>
.banner {
  margin: 16px 24px 0;
  padding: 12px 16px;
  border-radius: 10px;
  background: var(--rail-selected);
  color: var(--on-rail);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}
.title {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
  font-weight: 600;
}
.dot {
  color: var(--accent);
}
.summary {
  font-size: 14px;
  color: var(--rail-icon);
}
.answer {
  display: inline-flex;
  align-items: center;
  height: 36px;
  padding: 0 14px;
  border: 1px solid var(--rail-border);
  border-radius: 8px;
  color: var(--on-rail);
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
}
.answer:hover {
  background: var(--rail-active);
  color: var(--on-rail);
}
@media (max-width: 720px) {
  .banner {
    margin: 12px 16px 0;
  }
}
</style>
