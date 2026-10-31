<script setup lang="ts">
import {
  AGENT_LABELS,
  prNumber,
  type AgentQuestion,
  type AgentRun,
  type DevApk,
  type Review,
  type Ticket,
  type TicketForgeStatus,
} from '@kanbrigade/shared'
import { computed, ref } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import { useNow } from '@/composables/useNow'
import { t } from '@/i18n'
import { duration } from '@/lib/format'
import { latestApk } from '@/lib/apk'
import { ciFixInstructions, failedChecks, isActive, roleName } from '@/lib/labels'
import { useChatStore } from '@/stores/chat'
import { useRunsStore } from '@/stores/runs'

const props = defineProps<{
  projectId: string
  ticket: Ticket
  run?: AgentRun
  question?: AgentQuestion
  reviews?: Review[]
  forge?: TicketForgeStatus
  /** APK built by the dev agent (Android projects). */
  devApk?: DevApk
  /** Card of the mobile list: actions as big buttons (install the APK, send back to dev). */
  actions?: boolean
}>()

const now = useNow()
const runs = useRunsStore()
const chat = useChatStore()
const sending = ref(false)
const actionError = ref<string>()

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

const note = computed(() => {
  const run = props.run
  if (props.ticket.status === 'ready' && run?.role === 'spec' && run.status === 'succeeded') {
    return t('ticketCard.specDone')
  }
  return undefined
})

const pr = computed(() => props.forge?.number ?? prNumber(props.ticket.prUrl))

const prState = computed(() => {
  if (props.forge?.state === 'merged') return t('ticketCard.merged')
  if (props.forge?.state === 'closed') return t('ticketCard.prClosed')
  return props.ticket.status === 'done' && pr.value ? t('ticketCard.done') : undefined
})

/** CI only matters for open PRs; the APK stays, whatever the state of the ticket. */
const openPr = computed(() => (props.forge?.state === 'open' ? props.forge : undefined))
const apk = computed(() => latestApk(props.forge, props.devApk)?.apk)
const failed = computed(() => (openPr.value ? failedChecks(openPr.value) : []))
const canSendBack = computed(
  () => openPr.value?.ci === 'failure' && !(props.run && isActive(props.run)),
)

async function sendBackToDev() {
  if (!openPr.value) return
  sending.value = true
  actionError.value = undefined
  try {
    await runs.start(props.projectId, props.ticket.id, {
      role: 'dev',
      instructions: ciFixInstructions(openPr.value),
    })
  } catch (e) {
    actionError.value = (e as Error).message
  } finally {
    sending.value = false
  }
}

const review = computed(() => {
  const latest = props.reviews?.[0]
  if (!latest) return undefined
  const blocking = latest.remarks.filter((r) => r.level === 'bloquant').length
  const remarks = t('ticketCard.remarks', latest.remarks.length)
  return blocking ? t('ticketCard.withBlocking', { remarks, n: blocking }, blocking) : remarks
})

const showBranch = computed(
  () => props.ticket.branch && (props.ticket.status === 'dev' || running.value !== undefined),
)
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
      <div class="question-text">{{ question.question }}</div>
      <RouterLink
        :to="{ name: 'run', params: { runId: question.runId } }"
        class="btn btn-primary btn-sm answer"
      >
        {{ $t('ticketCard.answer') }}
      </RouterLink>
    </div>
    <div v-if="run || pr || openPr || apk" class="chips">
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
    <div v-if="actions && (apk || canSendBack)" class="actions">
      <a v-if="apk" :href="apk.downloadPath" class="btn btn-lg" download>
        {{ $t('ticketCard.installApk') }}
      </a>
      <button
        v-if="canSendBack"
        type="button"
        class="btn btn-lg"
        :disabled="sending"
        @click="sendBackToDev"
      >
        {{ $t('ticketCard.sendBack') }}
      </button>
    </div>
    <p v-if="actionError" class="error-text small" role="alert">{{ actionError }}</p>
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
