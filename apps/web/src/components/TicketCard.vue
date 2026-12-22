<script setup lang="ts">
import {
  AGENT_LABELS,
  findColumn,
  prNumber,
  type AgentQuestion,
  type AgentRun,
  type DevApk,
  type Review,
  type Ticket,
  type TicketForgeStatus,
} from '@kanbrigade/shared'
import { computed } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import { useNow } from '@/composables/useNow'
import { t } from '@/i18n'
import { duration } from '@/lib/format'
import { latestApk } from '@/lib/apk'
import { useWorkflow } from '@/composables/useWorkflow'
import { failedChecks, isActive, profileOf, roleLabel, roleName } from '@/lib/labels'
import { useChatStore } from '@/stores/chat'

const props = defineProps<{
  projectId: string
  ticket: Ticket
  run?: AgentRun
  question?: AgentQuestion
  reviews?: Review[]
  forge?: TicketForgeStatus
  /** APK built by the dev agent (Android projects). */
  devApk?: DevApk
  /** Card of the mobile list: the APK install as a big button. */
  actions?: boolean
}>()

const now = useNow()
const chat = useChatStore()
const workflow = useWorkflow(() => props.projectId)
const column = computed(() => findColumn(workflow.value, props.ticket.status))

const running = computed(() => {
  const run = props.run
  if (!run || !isActive(run) || run.status === 'waiting_input') return undefined
  if (run.status === 'queued') return t('ticketCard.queued')
  if (run.mode === 'sync') return t('ticketCard.terminalOpen')
  return duration(run.startedAt, undefined, now.value)
})

const failedRun = computed(() =>
  props.run && ['failed', 'interrupted'].includes(props.run.status) ? props.run : undefined,
)

/** The ticket waits in a column without agent, after an agent's step that succeeded. */
const note = computed(() => {
  const run = props.run
  const current = column.value
  if (!run || run.status !== 'succeeded' || !current || current.agent) return undefined
  if (current.id === workflow.value.entry || current.id === workflow.value.done) return undefined
  return t('ticketCard.stepDone', { role: roleLabel(run.role) })
})

const pr = computed(() => props.forge?.number ?? prNumber(props.ticket.prUrl))

const prState = computed(() => {
  if (props.forge?.state === 'merged') return t('ticketCard.merged')
  if (props.forge?.state === 'closed') return t('ticketCard.prClosed')
  return props.ticket.status === workflow.value.done && pr.value ? t('ticketCard.done') : undefined
})

/** CI only matters for open PRs; the APK stays, whatever the state of the ticket. */
const openPr = computed(() => (props.forge?.state === 'open' ? props.forge : undefined))
const apk = computed(() => latestApk(props.forge, props.devApk)?.apk)
const failed = computed(() => (openPr.value ? failedChecks(openPr.value) : []))
const review = computed(() => {
  const latest = props.reviews?.[0]
  if (!latest) return undefined
  const blocking = latest.remarks.filter((r) => r.level === 'bloquant').length
  const remarks = t('ticketCard.remarks', latest.remarks.length)
  return blocking ? t('ticketCard.withBlocking', { remarks, n: blocking }, blocking) : remarks
})

/** The branch, while an agent pushing code has the ticket or an agent runs. */
const showBranch = computed(() => {
  const agent = column.value?.agent
  const pushes = agent !== undefined && Boolean(profileOf(agent)?.git)
  return props.ticket.branch && (pushes || running.value !== undefined)
})
</script>

<template>
  <article
    class="card ticket"
    :class="{ flash: chat.isHighlighted(projectId, ticket.id) }"
    :data-id="ticket.id"
  >
    <div class="top">
      <span class="mono id">#{{ ticket.id }}</span>
      <span v-if="running" class="running"><span class="dot"></span>{{ running }}</span>
      <span v-else-if="prState" class="muted">{{ prState }}</span>
    </div>
    <RouterLink
      :to="{ name: 'ticket', params: { projectId, ticketId: ticket.id } }"
      class="title stretched"
    >
      {{ ticket.title }}
    </RouterLink>
    <div v-if="note" class="note">{{ note }}</div>
    <div v-if="question" class="question">
      <div class="question-label">{{ $t('questionForm.label') }}</div>
      <div class="question-text" :title="question.question">{{ question.question }}</div>
      <RouterLink
        :to="{ name: 'run', params: { runId: question.runId } }"
        class="btn btn-primary btn-sm answer"
      >
        {{ $t('ticketCard.answer') }}
      </RouterLink>
    </div>
    <div v-if="run || pr || openPr || apk || ticket.source" class="chips">
      <a
        v-if="ticket.source"
        :href="ticket.source.url"
        target="_blank"
        rel="noopener"
        class="chip chip-mono chip-outline"
        @click.stop
      >
        {{
          ticket.source.kind === 'pr'
            ? $t('automations.sourcePr', { number: ticket.source.number })
            : $t('automations.source', { number: ticket.source.number })
        }}
      </a>
      <span v-if="run" class="chip">{{ AGENT_LABELS[run.agent] }}</span>
      <span v-if="run && isActive(run)" class="chip chip-outline">{{
        run.mode === 'async' ? 'async' : 'sync'
      }}</span>
      <span v-if="pr" class="chip chip-mono">PR #{{ pr }}</span>
      <template v-if="openPr">
        <span v-if="openPr.ci === 'success'" class="chip chip-ok">{{ $t('ci.success') }}</span>
        <span
          v-else-if="openPr.ci === 'failure'"
          class="chip chip-danger"
          :title="failed.join(', ')"
        >
          {{ $t('ci.failure')
          }}<template v-if="actions && failed.length === 1"> · {{ failed[0] }}</template>
        </span>
        <span v-else-if="openPr.ci === 'pending'" class="chip chip-outline">{{
          $t('ci.pending')
        }}</span>
      </template>
      <span v-if="apk" class="chip chip-info">
        <AppIcon name="qr" :size="12" :stroke-width="2" />{{
          actions ? $t('ticketCard.apkReady') : 'APK'
        }}
      </span>
      <span v-if="failedRun" class="chip chip-danger" :title="failedRun.result">
        {{ failedRun.status === 'failed' ? $t('ticketCard.failed') : $t('runStatus.interrupted') }}
        · {{ roleName(failedRun.role) }}
      </span>
    </div>
    <div v-if="review" class="review">{{ $t('ticketCard.review', { review }) }}</div>
    <div v-if="showBranch" class="mono branch">⎇ {{ ticket.branch }}</div>
    <div v-if="actions && apk" class="actions">
      <a v-if="apk" :href="apk.downloadPath" class="btn btn-lg" download>
        {{ $t('ticketCard.installApk') }}
      </a>
    </div>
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
  border-color: var(--border-hover);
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
/* The whole card opens the ticket; the buttons stay clickable on top. */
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
/* The full question is on the ticket and run pages. */
.question-text {
  font-size: 13px;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  overflow: hidden;
  overflow-wrap: anywhere;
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
.actions {
  position: relative;
  z-index: 1;
  display: flex;
  gap: 8px;
}
.actions .btn {
  flex: 1;
}
.small {
  margin: 0;
  font-size: 12px;
}
.branch {
  font-size: 11px;
  color: var(--subtle);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* Ticket the chat agent just created or changed. */
.ticket.flash {
  animation: flash 4s ease-out;
}
@keyframes flash {
  0%,
  40% {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
}
@media (prefers-reduced-motion: reduce) {
  .ticket.flash {
    animation: none;
    border-color: var(--accent);
  }
}
</style>
