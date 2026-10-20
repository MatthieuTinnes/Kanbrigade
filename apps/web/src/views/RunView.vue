<script setup lang="ts">
import { AGENT_LABELS, ROLE_LABELS, ticketCheckboxes, type AgentQuestion } from '@kanbrigade/shared'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { api } from '@/api/client'
import AppIcon from '@/components/AppIcon.vue'
import MarkdownView from '@/components/MarkdownView.vue'
import QuestionForm from '@/components/QuestionForm.vue'
import RunThread from '@/components/RunThread.vue'
import TerminalView from '@/components/TerminalView.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import { useNow } from '@/composables/useNow'
import { clock, duration, timeAgo } from '@/lib/format'
import { isActive, MODE_LABELS, RUN_STATUS_LABELS, runStatusChip } from '@/lib/labels'
import { useProjectsStore } from '@/stores/projects'
import { useQuestionsStore } from '@/stores/questions'
import { useRunsStore } from '@/stores/runs'
import { useTicketsStore } from '@/stores/tickets'

const props = defineProps<{ runId: string }>()

const isMobile = useIsMobile()
const now = useNow()
const projects = useProjectsStore()
const runs = useRunsStore()
const tickets = useTicketsStore()
const questions = useQuestionsStore()

const error = ref<string>()
const log = ref('')
const nudge = ref('')
const terminalSize = ref<string>()
let logTimer: ReturnType<typeof setInterval> | undefined

const run = computed(() => runs.runs[props.runId])
const project = computed(() => run.value && projects.byId(run.value.projectId))
const ticket = computed(() => run.value && tickets.find(run.value.projectId, run.value.ticketId))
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
  if (r.status === 'waiting_input') return 'En pause · attend votre réponse'
  if (r.status === 'running' && r.mode === 'sync') return 'Synchrone · attaché'
  return RUN_STATUS_LABELS[r.status]
})

watch(
  () => props.runId,
  async (id) => {
    error.value = undefined
    log.value = ''
    try {
      await Promise.all([runs.loadOne(id), runs.loadEvents(id)])
      const r = runs.runs[id]!
      await tickets.loadOne(r.projectId, r.ticketId)
    } catch (e) {
      error.value = (e as Error).message
    }
  },
  { immediate: true },
)

// Journal en lecture seule du mode synchrone (téléphone, ou session terminée).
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

const readOnlyRole = computed(() => run.value?.role === 'spec')
</script>

<template>
  <div v-if="run" class="run-page">
    <header class="page-header">
      <nav aria-label="Fil d’Ariane" class="breadcrumb">
        <RouterLink :to="{ name: 'board', params: { projectId: run.projectId } }">
          {{ project?.name ?? run.projectId }}
        </RouterLink>
        <span aria-hidden="true">/</span>
        <RouterLink :to="{ name: 'runs' }">Exécutions</RouterLink>
        <span aria-hidden="true">/</span>
        <span>{{ ROLE_LABELS[run.role].toLowerCase() }} #{{ run.ticketId }}</span>
      </nav>
      <div class="row">
        <span class="mono ticket-id">#{{ run.ticketId }}</span>
        <h1>{{ ticket?.title ?? run.ticketTitle }}</h1>
        <span class="chip status" :class="runStatusChip(run.status)">
          <span v-if="isActive(run)" class="dot" aria-hidden="true"></span>{{ statusText }}
        </span>
        <span class="spacer"></span>
        <RouterLink
          :to="{ name: 'ticket', params: { projectId: run.projectId, ticketId: run.ticketId } }"
          class="btn"
        >
          {{ run.mode === 'sync' && showTerminal ? 'Détacher' : 'Ouvrir le ticket' }}
        </RouterLink>
        <button v-if="isActive(run)" type="button" class="btn btn-danger" @click="cancel">
          {{ run.mode === 'sync' ? 'Terminer la session' : 'Arrêter l’exécution' }}
        </button>
      </div>
      <div class="meta">
        Agent {{ ROLE_LABELS[run.role].toLowerCase() }} · {{ AGENT_LABELS[run.agent] }} ·
        {{ MODE_LABELS[run.mode] }}<template v-if="readOnlyRole"> · lecture seule</template>
        <template v-if="run.tmuxSession">
          · session tmux <span class="mono">{{ run.tmuxSession }}</span></template
        >
        · {{ run.startedAt ? `démarrée à ${clock(run.startedAt)}` : 'en file d’attente' }}
        <template v-if="!isActive(run) && run.startedAt">
          · {{ duration(run.startedAt, run.finishedAt) }}</template
        >
        <template v-if="run.costUsd"> · {{ run.costUsd.toFixed(2) }} $</template>
      </div>
      <p v-if="run.result && !isActive(run)" class="result">{{ run.result }}</p>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    </header>

    <div class="page-body">
      <!-- Mode synchrone : terminal interactif sur ordinateur -->
      <section v-if="showTerminal" aria-label="Terminal" class="page-main terminal-card">
        <div class="terminal-bar mono">
          <span>{{ run.agent }}</span>
          <span class="path">{{ run.workdir }}</span>
          <span class="spacer"></span>
          <span>{{ terminalSize }}</span>
        </div>
        <!-- Le run passe en cours avant que la session tmux n'existe : on attend son nom. -->
        <TerminalView
          v-if="run.tmuxSession"
          :key="run.tmuxSession"
          :run-id="run.id"
          @size="(c, r) => (terminalSize = `${c} × ${r}`)"
        />
        <p v-else class="terminal-pending muted">Ouverture de la session tmux…</p>
        <div class="terminal-bar mono">
          <span>[{{ run.tmuxSession }}] 0:{{ run.agent }}*</span>
          <span class="spacer"></span>
          <span>{{ ticket?.branch }}</span>
        </div>
      </section>

      <!-- Mode synchrone : journal en lecture seule -->
      <section v-else-if="showLog" aria-label="Journal de la session" class="page-main">
        <p v-if="isMobile && isActive(run)" class="muted">
          Journal en lecture seule. Le terminal interactif s’ouvre sur ordinateur.
        </p>
        <pre class="log card mono" role="log">{{ log || 'Aucune sortie.' }}</pre>
        <form v-if="isActive(run)" class="nudge" @submit.prevent="sendNudge">
          <label for="nudge" class="visually-hidden">Consigne pour l’agent</label>
          <input
            id="nudge"
            v-model="nudge"
            class="input"
            placeholder="Une consigne pour l’agent…"
          />
          <button type="submit" class="btn btn-primary" aria-label="Envoyer">
            <AppIcon name="send" :size="18" />
          </button>
        </form>
      </section>

      <!-- Mode asynchrone : fil de l'exécution -->
      <section v-else aria-label="Fil de l’exécution" class="page-main thread-col">
        <RunThread :events="events" :agent="run.agent" />
        <p v-if="!events.length" class="muted">
          {{
            run.status === 'queued' ? 'En attente d’une place dans la file…' : 'L’agent démarre…'
          }}
        </p>
        <QuestionForm
          v-if="pending"
          :key="pending.id"
          :question="pending"
          :compact="isMobile"
          class="question"
        />
      </section>

      <aside class="page-aside" aria-label="Contexte">
        <template v-if="run.mode === 'sync'">
          <section v-if="criteria.length" class="card side">
            <h2 class="section-title">Critères du ticket</h2>
            <label v-for="c in criteria" :key="c.text" class="criterion">
              <input type="checkbox" :checked="c.checked" disabled />
              {{ c.text }}
            </label>
          </section>
          <section class="card side">
            <h2 class="section-title">Espace de travail</h2>
            <dl class="facts">
              <dt>Branche</dt>
              <dd class="mono small">{{ ticket?.branch ?? '—' }}</dd>
              <dt>Dossier</dt>
              <dd class="mono small">{{ run.workdir ?? '—' }}</dd>
              <dt>Ouverte</dt>
              <dd>{{ run.startedAt ? `depuis ${clock(run.startedAt)}` : '—' }}</dd>
            </dl>
          </section>
          <section v-if="!isMobile" class="card side">
            <h2 class="section-title">Sur téléphone</h2>
            <p class="small">
              La session s’affiche en journal lecture seule ; on peut y envoyer une consigne courte.
            </p>
          </section>
        </template>

        <section v-else-if="ticket" class="card side">
          <div class="side-head">
            <h2 class="section-title">Le ticket, en direct</h2>
            <span class="small muted">{{ timeAgo(ticket.updatedAt, now) }}</span>
          </div>
          <MarkdownView v-if="ticket.body.trim()" :source="ticket.body" class="live" />
          <p v-else class="muted small">Le ticket est encore vide.</p>
        </section>

        <section v-if="otherQuestions.length" class="card side">
          <h2 class="section-title">
            Autre{{ otherQuestions.length > 1 ? 's' : '' }} question{{
              otherQuestions.length > 1 ? 's' : ''
            }}
            en attente
          </h2>
          <RouterLink
            v-for="q in otherQuestions"
            :key="q.id"
            :to="{ name: 'run', params: { runId: q.runId } }"
            class="other"
          >
            <span class="small muted">
              <span class="mono">#{{ q.ticketId }}</span> ·
              {{ ROLE_LABELS[q.role].toLowerCase() }} · {{ AGENT_LABELS[q.agent] }} ·
              {{ timeAgo(q.createdAt, now) }}
            </span>
            <span class="other-text">{{ q.question }}</span>
          </RouterLink>
        </section>
      </aside>
    </div>
  </div>
  <p v-else-if="error" class="empty error-text">{{ error }}</p>
  <p v-else class="empty">Chargement…</p>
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
.facts {
  margin: 0;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 10px 16px;
  font-size: 14px;
}
.facts dt {
  color: var(--subtle);
}
.facts dd {
  margin: 0;
  overflow-wrap: anywhere;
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
