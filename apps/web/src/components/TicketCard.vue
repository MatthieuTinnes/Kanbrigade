<script setup lang="ts">
import {
  AGENT_LABELS,
  prNumber,
  type AgentQuestion,
  type AgentRun,
  type Review,
  type Ticket,
} from '@kanbrigade/shared'
import { computed } from 'vue'
import { useNow } from '@/composables/useNow'
import { duration, plural } from '@/lib/format'
import { isActive } from '@/lib/labels'

const props = defineProps<{
  projectId: string
  ticket: Ticket
  run?: AgentRun
  question?: AgentQuestion
  reviews?: Review[]
}>()

const now = useNow()

const running = computed(() => {
  const run = props.run
  if (!run || !isActive(run) || run.status === 'waiting_input') return undefined
  if (run.status === 'queued') return 'en file'
  if (run.mode === 'sync') return 'terminal ouvert'
  return duration(run.startedAt, undefined, now.value)
})

const failed = computed(() =>
  props.run && ['failed', 'interrupted'].includes(props.run.status) ? props.run : undefined,
)

const note = computed(() => {
  const run = props.run
  if (props.ticket.status === 'ready' && run?.role === 'spec' && run.status === 'succeeded') {
    return 'Spec validée'
  }
  return undefined
})

const pr = computed(() => prNumber(props.ticket.prUrl))

const review = computed(() => {
  const latest = props.reviews?.[0]
  if (!latest) return undefined
  const blocking = latest.remarks.filter((r) => r.level === 'bloquant').length
  const remarks = plural(latest.remarks.length, 'remarque')
  return blocking ? `${remarks} dont ${blocking} bloquante(s)` : remarks
})

const showBranch = computed(
  () => props.ticket.branch && (props.ticket.status === 'dev' || running.value !== undefined),
)
</script>

<template>
  <article class="card ticket" :data-id="ticket.id">
    <div class="top">
      <span class="mono id">#{{ ticket.id }}</span>
      <span v-if="running" class="running"><span class="dot"></span>{{ running }}</span>
      <span v-else-if="ticket.status === 'done' && pr" class="muted">Terminé</span>
    </div>
    <RouterLink
      :to="{ name: 'ticket', params: { projectId, ticketId: ticket.id } }"
      class="title stretched"
    >
      {{ ticket.title }}
    </RouterLink>
    <div v-if="note" class="note">{{ note }}</div>
    <div v-if="question" class="question">
      <div class="question-label">Question de l’agent</div>
      <div class="question-text">{{ question.question }}</div>
      <RouterLink
        :to="{ name: 'run', params: { runId: question.runId } }"
        class="btn btn-primary btn-sm answer"
      >
        Répondre
      </RouterLink>
    </div>
    <div v-if="run || pr" class="chips">
      <span v-if="run" class="chip">{{ AGENT_LABELS[run.agent] }}</span>
      <span v-if="run && isActive(run)" class="chip chip-outline">{{
        run.mode === 'async' ? 'async' : 'sync'
      }}</span>
      <span v-if="pr" class="chip chip-mono">PR #{{ pr }}</span>
      <span v-if="failed" class="chip chip-danger" :title="failed.result">
        {{ failed.status === 'failed' ? 'Échec' : 'Interrompue' }} · {{ failed.role }}
      </span>
    </div>
    <div v-if="review" class="review">Review de l’agent : {{ review }}</div>
    <div v-if="showBranch" class="mono branch">⎇ {{ ticket.branch }}</div>
  </article>
</template>

<style scoped>
.ticket {
  position: relative;
  padding: 12px;
  border-radius: 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  cursor: grab;
}
.ticket:hover {
  border-color: #c9ced8;
}
.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.id {
  font-size: 12px;
  color: var(--subtle);
}
.running {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ok-text);
}
.running .dot {
  width: 7px;
  height: 7px;
  color: var(--ok);
}
.muted {
  font-size: 12px;
  color: var(--subtle);
}
.title {
  font-size: 14px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--text);
  text-decoration: none;
}
/* Toute la carte ouvre le ticket ; les boutons restent cliquables par-dessus. */
.stretched::after {
  content: '';
  position: absolute;
  inset: 0;
}
.note {
  font-size: 12px;
  color: var(--ok-text);
}
.question {
  position: relative;
  z-index: 1;
  border: 1px solid var(--accent);
  border-radius: 8px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--question-bg);
  cursor: default;
}
.question-label {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--accent);
}
.question-text {
  font-size: 13px;
  line-height: 1.4;
}
.answer {
  align-self: flex-start;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.review {
  font-size: 12px;
  color: var(--muted);
}
.branch {
  font-size: 11px;
  color: var(--subtle);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
