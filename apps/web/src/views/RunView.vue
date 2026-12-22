<script setup lang="ts">
import { AGENT_LABELS, ticketCheckboxes, type AgentQuestion } from '@kanbrigade/shared'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '@/api/client'
import AppIcon from '@/components/AppIcon.vue'
import MarkdownView from '@/components/MarkdownView.vue'
import QuestionForm from '@/components/QuestionForm.vue'
import RunThread from '@/components/RunThread.vue'
import TerminalView from '@/components/TerminalView.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import { useNow } from '@/composables/useNow'
import { clock, duration, timeAgo, tokenDetails, tokens, usd } from '@/lib/format'
import {
  isActive,
  modeLabel,
  profileOf,
  roleName,
  runStatusChip,
  subjectRef,
  runStatusLabel,
} from '@/lib/labels'
import { useProjectsStore } from '@/stores/projects'
import { useQuestionsStore } from '@/stores/questions'
import { useRunsStore } from '@/stores/runs'
import { useSettingsStore } from '@/stores/settings'
import { useTicketsStore } from '@/stores/tickets'

const props = defineProps<{ runId: string }>()

const isMobile = useIsMobile()
const now = useNow()
const projects = useProjectsStore()
const runs = useRunsStore()
const tickets = useTicketsStore()
const questions = useQuestionsStore()
const settings = useSettingsStore()
const { t } = useI18n()

const error = ref<string>()
const log = ref('')
const nudge = ref('')
const terminalSize = ref<string>()
let logTimer: ReturnType<typeof setInterval> | undefined

const run = computed(() => runs.runs[props.runId])
const project = computed(() => run.value && projects.byId(run.value.projectId))
const ticket = computed(() =>
  run.value?.subject.kind === 'ticket'
    ? tickets.find(run.value.projectId, run.value.subject.ticketId)
    : undefined,
)
/** The pull request of a run without a ticket. */
const pr = computed(() => (run.value?.subject.kind === 'pr' ? run.value.subject : undefined))
const events = computed(() => runs.events[props.runId] ?? [])
const pending = computed<AgentQuestion | undefined>(() =>
  questions.pending.find((q) => q.runId === props.runId),
)
const otherQuestions = computed(() => questions.pending.filter((q) => q.runId !== props.runId))
const criteria = computed(() => ticketCheckboxes(ticket.value?.body ?? ''))
const showTerminal = computed(
  () => run.value?.mode === 'sync' && run.value.status === 'running' && !isMobile.value,
)
const showLog = computed(() => run.value?.mode === 'sync' && !showTerminal.value)

const statusText = computed(() => {
  const r = run.value
  if (!r) return ''
  if (r.status === 'waiting_input') return t('run.paused')
  if (r.status === 'running' && r.mode === 'sync') return t('run.attached')
  return runStatusLabel(r.status)
})

watch(
  () => props.runId,
  async (id) => {
    error.value = undefined
    log.value = ''
    try {
      await Promise.all([runs.loadOne(id), runs.loadEvents(id)])
      const r = runs.runs[id]!
      if (r.subject.kind === 'ticket') await tickets.loadOne(r.projectId, r.subject.ticketId)
    } catch (e) {
      error.value = (e as Error).message
    }
  },
  { immediate: true },
)

// Read-only log of the sync mode (phone, or session over).
watch(
  showLog,
  (visible) => {
    clearInterval(logTimer)
    if (!visible) return
    const refresh = async () => {
      log.value = (await api.runLog(props.runId).catch(() => ({ text: log.value }))).text
    }
    void refresh()
    logTimer = setInterval(refresh, 3000)
  },
  { immediate: true },
)
// Human labels of the models; the raw value is shown until (or unless) the harness lists them.
onMounted(() => void settings.loadModels())
onBeforeUnmount(() => clearInterval(logTimer))

async function cancel() {
  try {
    await runs.cancel(props.runId)
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function sendNudge() {
  const text = nudge.value.trim()
  if (!text) return
  try {
    await api.sendInput(props.runId, text)
    nudge.value = ''
  } catch (e) {
    error.value = (e as Error).message
  }
}

/** A read-only profile: the terminal says it does not modify the repository. */
const readOnlyRole = computed(() =>
  run.value ? profileOf(run.value.role)?.access === 'read' : false,
)
</script>

<template>
  <div v-if="run" class="run-page">
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope scope-project">{{ $t('sidebar.project') }}</span>
        <RouterLink :to="{ name: 'board', params: { projectId: run.projectId } }">
          {{ project?.name ?? run.projectId }}
        </RouterLink>
        <span aria-hidden="true">/</span>
        <RouterLink :to="{ name: 'runs' }">{{ $t('nav.runs') }}</RouterLink>
        <span aria-hidden="true">/</span>
        <span>{{ roleName(run.role) }} {{ subjectRef(run.subject) }}</span>
      </nav>
      <div class="row">
        <span class="mono ticket-id">{{ subjectRef(run.subject) }}</span>
        <h1>{{ ticket?.title ?? run.ticketTitle }}</h1>
        <span class="chip status" :class="runStatusChip(run.status)">
          <span v-if="isActive(run)" class="dot" aria-hidden="true"></span>{{ statusText }}
        </span>
        <span class="spacer"></span>
        <a v-if="pr" :href="pr.url" target="_blank" rel="noopener" class="btn">
          {{ $t('run.openPr') }}
        </a>
        <RouterLink
          v-if="run.automation"
          :to="{
            name: 'execution',
            params: { projectId: run.projectId, executionId: run.automation.executionId },
          }"
          class="btn"
        >
          {{ $t('run.openExecution') }}
        </RouterLink>
        <RouterLink
          v-if="run.subject.kind === 'ticket'"
          :to="{ name: 'ticket', params: { projectId: run.projectId, ticketId: run.ticketId } }"
          class="btn"
        >
          {{ run.mode === 'sync' && showTerminal ? $t('run.detach') : $t('run.openTicket') }}
        </RouterLink>
        <button v-if="isActive(run)" type="button" class="btn btn-danger" @click="cancel">
          {{ run.mode === 'sync' ? $t('run.endSession') : $t('run.stop') }}
        </button>
      </div>
      <div class="meta">
        {{ $t('questions.agent', { role: roleName(run.role) }) }} · {{ AGENT_LABELS[run.agent] }} ·
        <span class="mono" :title="$t('models.model')">{{
          settings.runModelLabel(run.agent, run.model, run.effort)
        }}</span>
        ·
        {{ modeLabel(run.mode)
        }}<template v-if="readOnlyRole"> · {{ $t('run.readOnly') }}</template>
        <template v-if="run.tmuxSession">
          · {{ $t('run.tmuxSession') }} <span class="mono">{{ run.tmuxSession }}</span></template
        >
        ·
        {{
          run.startedAt ? $t('run.startedAt', { time: clock(run.startedAt) }) : $t('run.inQueue')
        }}
        <template v-if="!isActive(run) && run.startedAt">
          · {{ duration(run.startedAt, run.finishedAt) }}</template
        >
        <template v-if="run.costUsd !== undefined"> · {{ usd(run.costUsd) }}</template>
        <template v-if="run.tokens">
          · <span :title="tokenDetails(run.tokens)">{{ tokens(run.tokens) }}</span></template
        >
      </div>
      <p v-if="run.result && !isActive(run)" class="result">{{ run.result }}</p>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    </header>

    <div class="page-body">
      <!-- Sync mode: interactive terminal on a computer -->
      <section v-if="showTerminal" :aria-label="$t('run.terminal')" class="page-main terminal-card">
        <div class="terminal-bar mono">
          <span>{{ run.agent }}</span>
          <span class="path">{{ run.workdir }}</span>
          <span class="spacer"></span>
          <span>{{ terminalSize }}</span>
        </div>
        <!-- The run is running before the tmux session exists: wait for its name. -->
        <TerminalView
          v-if="run.tmuxSession"
          :key="run.tmuxSession"
          :run-id="run.id"
          @size="(c, r) => (terminalSize = `${c} × ${r}`)"
        />
        <p v-else class="terminal-pending muted">{{ $t('run.openingTmux') }}</p>
        <div class="terminal-bar mono">
          <span>[{{ run.tmuxSession }}] 0:{{ run.agent }}*</span>
          <span class="spacer"></span>
          <span>{{ ticket?.branch }}</span>
        </div>
      </section>

      <!-- Sync mode: read-only log -->
      <section v-else-if="showLog" :aria-label="$t('run.log')" class="page-main">
        <p v-if="isMobile && isActive(run)" class="muted">
          {{ $t('run.logHint') }}
        </p>
        <pre class="log card mono" role="log">{{ log || $t('run.noOutput') }}</pre>
        <form v-if="isActive(run)" class="nudge" @submit.prevent="sendNudge">
          <label for="nudge" class="visually-hidden">{{ $t('run.nudge') }}</label>
          <input
            id="nudge"
            v-model="nudge"
            class="input"
            :placeholder="$t('run.nudgePlaceholder')"
          />
          <button type="submit" class="btn btn-primary" :aria-label="$t('chat.send')">
            <AppIcon name="send" :size="18" />
          </button>
        </form>
      </section>

      <!-- Async mode: thread of the run -->
      <section v-else :aria-label="$t('run.thread')" class="page-main thread-col">
        <RunThread :events="events" :agent="run.agent" />
        <p v-if="!events.length" class="muted">
          {{ run.status === 'queued' ? $t('run.waitingSlot') : $t('run.starting') }}
        </p>
        <QuestionForm
          v-if="pending"
          :key="pending.id"
          :question="pending"
          :compact="isMobile"
          class="question"
        />
      </section>

      <aside class="page-aside" :aria-label="$t('run.context')">
        <template v-if="run.mode === 'sync'">
          <section v-if="criteria.length" class="card side">
            <h2 class="section-title">{{ $t('run.criteria') }}</h2>
            <label v-for="c in criteria" :key="c.text" class="criterion">
              <input type="checkbox" :checked="c.checked" disabled />
              {{ c.text }}
            </label>
          </section>
          <section class="card side">
            <h2 class="section-title">{{ $t('run.workspace') }}</h2>
            <dl class="facts">
              <dt>{{ $t('run.branch') }}</dt>
              <dd class="mono small">{{ ticket?.branch ?? '—' }}</dd>
              <dt>{{ $t('run.folder') }}</dt>
              <dd class="mono small">{{ run.workdir ?? '—' }}</dd>
              <dt>{{ $t('run.opened') }}</dt>
              <dd>{{ run.startedAt ? $t('run.since', { time: clock(run.startedAt) }) : '—' }}</dd>
            </dl>
          </section>
          <section v-if="!isMobile" class="card side">
            <h2 class="section-title">{{ $t('run.onPhone') }}</h2>
            <p class="small">{{ $t('run.onPhoneHint') }}</p>
          </section>
        </template>

        <section v-else-if="ticket" class="card side">
          <div class="side-head">
            <h2 class="section-title">{{ $t('run.liveTicket') }}</h2>
            <span class="small muted">{{ timeAgo(ticket.updatedAt, now) }}</span>
          </div>
          <MarkdownView v-if="ticket.body.trim()" :source="ticket.body" class="live" />
          <p v-else class="muted small">{{ $t('run.emptyTicket') }}</p>
        </section>

        <section v-if="otherQuestions.length" class="card side">
          <h2 class="section-title">
            {{ $t('run.otherQuestions', otherQuestions.length) }}
          </h2>
          <RouterLink
            v-for="q in otherQuestions"
            :key="q.id"
            :to="{ name: 'run', params: { runId: q.runId } }"
            class="other"
          >
            <span class="small muted">
              <span class="mono">{{ subjectRef(q.subject) }}</span> · {{ roleName(q.role) }} ·
              {{ AGENT_LABELS[q.agent] }} ·
              {{ timeAgo(q.createdAt, now) }}
            </span>
            <span class="other-text">{{ q.question }}</span>
          </RouterLink>
        </section>
      </aside>
    </div>
  </div>
  <p v-else-if="error" class="empty error-text">{{ error }}</p>
  <p v-else class="empty">{{ $t('common.loading') }}</p>
</template>

<style scoped>
.ticket-id {
  font-size: 15px;
  color: var(--subtle);
}
.status {
  height: 30px;
  padding: 0 10px;
  font-size: 13px;
  font-weight: 600;
  gap: 6px;
}
.meta {
  font-size: 13px;
  color: var(--muted);
}
.result {
  margin: 0;
  font-size: 14px;
}
.thread-col {
  max-width: 820px;
  gap: 14px;
}
.question {
  margin: 8px 0 0 44px;
}
.terminal-card {
  gap: 0;
  border-radius: 12px;
  overflow: hidden;
  background: #16181d;
  border: 1px solid var(--rail);
}
.terminal-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 14px;
  background: #1f2228;
  color: var(--rail-icon);
  font-size: 12px;
}
.terminal-pending {
  margin: 0;
  height: 560px;
  padding: 12px;
  color: var(--rail-icon);
  font-size: 13px;
}
.terminal-bar .path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.log {
  margin: 0;
  padding: 16px;
  min-height: 320px;
  max-height: 70vh;
  overflow: auto;
  white-space: pre-wrap;
  font-size: 12px;
  line-height: 1.5;
}
.nudge {
  display: flex;
  gap: 8px;
}
.nudge .input {
  flex: 1;
}
.side {
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.live {
  font-size: 14px;
}
.criterion {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  font-size: 14px;
}
.criterion input {
  width: 18px;
  height: 18px;
  margin: 1px 0 0;
  accent-color: var(--accent);
}
.small {
  font-size: 12px;
}
.muted {
  color: var(--subtle);
}
.other {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px;
  margin: 0 -4px;
  border-radius: 8px;
  background: var(--surface-subtle);
  color: var(--text);
  text-decoration: none;
}
.other-text {
  font-size: 14px;
  font-weight: 500;
}
@media (max-width: 720px) {
  .question {
    margin-left: 0;
  }
}
</style>
