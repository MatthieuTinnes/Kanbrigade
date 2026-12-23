<script setup lang="ts">
import {
  HARNESSES,
  isExecutionOver,
  type AutomationExecutionDetail,
  type Review,
  type ReviewRemark,
} from '@kanbrigade/shared'
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { api, type ExecutionAction } from '@/api/client'
import MarkdownView from '@/components/MarkdownView.vue'
import QuestionForm from '@/components/QuestionForm.vue'
import RunThread from '@/components/RunThread.vue'
import { hasResult, STATE_CHIPS, stateLabel, stepLabel, targetLabel } from '@/lib/automations'
import { errorText } from '@/lib/errors'
import { clock, dateTime } from '@/lib/format'
import { roleName } from '@/lib/labels'
import { useAutomationsStore } from '@/stores/automations'
import { useProjectsStore } from '@/stores/projects'
import { useQuestionsStore } from '@/stores/questions'
import { useRunsStore } from '@/stores/runs'

const props = defineProps<{ projectId: string; executionId: string }>()

const router = useRouter()
const projects = useProjectsStore()
const automations = useAutomationsStore()
const runs = useRunsStore()
const questions = useQuestionsStore()

const project = computed(() => projects.byId(props.projectId))
const detail = ref<AutomationExecutionDetail>()
const review = ref<Review | null>()
const error = ref<string>()
const busy = ref(false)

/** The store has the latest state; what only this page shows is read again when it changes. */
const live = computed(() => automations.executions[props.projectId]?.[props.executionId])
const execution = computed(() => {
  if (detail.value?.id !== props.executionId) return undefined
  const newer = live.value && live.value.updatedAt >= detail.value.updatedAt
  return newer ? { ...detail.value, ...live.value } : detail.value
})

watch(
  [() => props.executionId, () => live.value?.updatedAt],
  async ([id]) => {
    if (detail.value?.id === id && detail.value.updatedAt === live.value?.updatedAt) return
    try {
      const read = await api.execution(props.projectId, id)
      if (id !== props.executionId) return
      detail.value = read
      if (!live.value) automations.upsertExecution(read)
      error.value = undefined
    } catch (e) {
      error.value = (e as Error).message
    }
  },
  { immediate: true },
)

const run = computed(() => {
  const id = execution.value?.runId
  return id ? runs.runs[id] : undefined
})
const events = computed(() => (run.value && runs.events[run.value.id]) ?? [])
const question = computed(() => questions.pending.find((q) => q.runId === execution.value?.runId))
watch(
  () => execution.value?.runId,
  (id) => {
    if (id) void Promise.all([runs.loadOne(id), runs.loadEvents(id)]).catch(() => undefined)
  },
  { immediate: true },
)
watch(
  () => [execution.value?.runId, execution.value?.state] as const,
  async ([id, state]) => {
    const reviews = execution.value?.action === 'review' && state && isExecutionOver(state)
    review.value = id && reviews ? await api.runReview(id).catch(() => null) : undefined
  },
  { immediate: true },
)

const LEVEL_CHIPS: Record<ReviewRemark['level'], string> = {
  bloquant: 'chip-danger',
  suggestion: 'chip-info',
  question: 'chip-warn',
}
const variables = computed(() =>
  Object.entries(execution.value?.variables ?? {})
    .filter(([name, value]) => value && !['title', 'url'].includes(name))
    .map(([name, value]) => [name, name === 'date' ? dateTime(value) : value] as const),
)
const canRetry = computed(
  () =>
    ['failed', 'abandoned'].includes(execution.value?.state ?? '') &&
    automations.find(props.projectId, execution.value!.automationId) !== undefined,
)
if (!automations.rules[props.projectId]) {
  void automations.loadRules(props.projectId).catch(() => undefined)
}
if (!automations.settings[props.projectId]) {
  void automations.loadSettings(props.projectId).catch(() => undefined)
}
const off = computed(() => automations.isOff(props.projectId))

async function act(action: ExecutionAction) {
  busy.value = true
  error.value = undefined
  try {
    const result = await automations.act(execution.value!, action)
    // Trying again is another execution.
    if (result.id !== props.executionId) {
      await router.push({
        name: 'execution',
        params: { projectId: props.projectId, executionId: result.id },
      })
    }
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div>
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope scope-project">{{ $t('sidebar.project') }}</span>
        <RouterLink :to="{ name: 'board', params: { projectId } }">
          {{ project?.name ?? projectId }}
        </RouterLink>
        <span aria-hidden="true">/</span>
        <RouterLink :to="{ name: 'automations', params: { projectId } }">
          {{ $t('nav.automations') }}
        </RouterLink>
        <span aria-hidden="true">/</span>
        <RouterLink
          v-if="execution && automations.find(projectId, execution.automationId)"
          :to="{
            name: 'automation',
            params: { projectId, automationId: execution.automationId },
          }"
        >
          {{ execution.automationName }}
        </RouterLink>
        <span v-else>{{ execution?.automationName }}</span>
      </nav>
      <div v-if="execution" class="row">
        <h1>{{ execution.title }}</h1>
        <span class="chip" :class="STATE_CHIPS[execution.state]">
          {{ stateLabel(execution.state) }}
        </span>
        <span class="spacer"></span>
        <template v-if="execution.state === 'approval'">
          <button class="btn btn-primary" :disabled="busy || off" @click="act('approve')">
            {{ $t('automations.actions.approve') }}
          </button>
          <button class="btn" :disabled="busy" @click="act('reject')">
            {{ $t('automations.actions.reject') }}
          </button>
        </template>
        <button
          v-else-if="!isExecutionOver(execution.state)"
          class="btn"
          :disabled="busy"
          @click="act('stop')"
        >
          {{ $t('automations.actions.stop') }}
        </button>
        <button v-if="canRetry" class="btn" :disabled="busy || off" @click="act('retry')">
          {{ $t('automations.actions.retry') }}
        </button>
      </div>
      <p v-if="execution?.reason" class="reason" :class="{ danger: execution.state === 'failed' }">
        {{ errorText(execution.reason) }}
      </p>
      <p v-if="off && (execution?.state === 'approval' || canRetry)" class="reason">
        {{ errorText({ code: 'automationsOff' }) }}
      </p>
    </header>

    <p v-if="error" class="empty error-text" role="alert">{{ error }}</p>
    <p v-if="!execution" class="empty">{{ error ? '' : $t('common.loading') }}</p>
    <div v-else class="page-body">
      <div class="page-main">
        <section v-if="question" class="card panel">
          <QuestionForm :key="question.id" :question="question" />
        </section>

        <section v-if="execution.report" class="card panel" aria-labelledby="report-title">
          <h2 id="report-title">{{ $t('automations.execution.report') }}</h2>
          <MarkdownView :source="execution.report" />
        </section>

        <section v-if="review" class="card panel" aria-labelledby="review-title">
          <h2 id="review-title">{{ $t('automations.execution.review') }}</h2>
          <p v-if="execution.outdated" class="reason">{{ $t('automations.execution.outdated') }}</p>
          <MarkdownView :source="review.summary" />
          <ul class="remarks">
            <li v-for="(remark, i) in review.remarks" :key="i">
              <span class="chip" :class="LEVEL_CHIPS[remark.level]">
                {{ $t(`automations.execution.levels.${remark.level}`) }}
              </span>
              <span>
                <code v-if="remark.file">{{ remark.file }}</code> {{ remark.text }}
              </span>
            </li>
          </ul>
        </section>

        <section v-if="run" aria-labelledby="thread-title" class="thread">
          <h2 id="thread-title" class="section-title">{{ $t('automations.execution.thread') }}</h2>
          <RunThread v-if="events.length" :events="events" :agent="run.agent" />
          <p v-else class="empty">{{ $t('automations.execution.noThread') }}</p>
        </section>
      </div>

      <aside class="page-aside" :aria-label="$t('automations.execution.details')">
        <section class="card panel" aria-labelledby="event-title">
          <h2 id="event-title">{{ $t('automations.execution.event') }}</h2>
          <dl class="facts">
            <dt>{{ $t(`automations.triggers.${execution.trigger}.name`) }}</dt>
            <dd>
              <a v-if="execution.url" :href="execution.url" target="_blank" rel="noopener">
                {{ execution.target ? targetLabel(execution.target) : execution.title }}
              </a>
              <template v-else>{{ execution.title }}</template>
            </dd>
            <template v-for="[name, value] in variables" :key="name">
              <dt>{{ $t(`automations.variables.${name}`) }}</dt>
              <dd class="variable">{{ value }}</dd>
            </template>
            <dt>{{ $t('automations.execution.startedAt') }}</dt>
            <dd>{{ dateTime(execution.createdAt) }}</dd>
          </dl>
          <p v-if="execution.external" class="hint">
            {{
              $t(
                `automations.execution.${execution.trustExternal ? 'externalTrusted' : 'external'}`,
              )
            }}
          </p>
          <p v-if="execution.manual" class="hint">{{ $t('automations.execution.manual') }}</p>
        </section>

        <section class="card panel" aria-labelledby="steps-title">
          <h2 id="steps-title">{{ $t('automations.execution.steps') }}</h2>
          <ol class="steps">
            <li v-for="(step, i) in execution.steps" :key="i">
              <span>{{ stepLabel(step) }}</span>
              <time :datetime="step.at">{{ clock(step.at) }}</time>
            </li>
          </ol>
        </section>

        <section
          v-if="run || hasResult(execution)"
          class="card panel"
          aria-labelledby="result-title"
        >
          <h2 id="result-title">{{ $t('automations.execution.links') }}</h2>
          <ul class="links">
            <li v-if="execution.prUrl">
              <a :href="execution.prUrl" target="_blank" rel="noopener">
                {{ $t('automations.execution.pr') }}
              </a>
            </li>
            <li v-for="id in [execution.ticketId, ...execution.tickets].filter(Boolean)" :key="id">
              <RouterLink :to="{ name: 'ticket', params: { projectId, ticketId: id } }">
                {{ $t('automations.execution.ticket', { id }) }}
              </RouterLink>
            </li>
            <li v-if="run">
              <RouterLink :to="{ name: 'run', params: { runId: run.id } }">
                {{
                  $t('automations.execution.run', {
                    role: roleName(run.role),
                    harness: HARNESSES[run.agent].label,
                  })
                }}
              </RouterLink>
            </li>
          </ul>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.reason,
.hint {
  margin: 0;
  color: var(--muted);
}
.reason.danger {
  color: var(--danger);
}
.hint {
  font-size: 12px;
}
.variable {
  max-height: 160px;
  overflow: auto;
  white-space: pre-wrap;
}
.steps,
.links,
.remarks {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.steps li {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}
.steps time {
  flex: 0 0 auto;
  font-size: 12px;
  color: var(--subtle);
}
.remarks li {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.thread {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
</style>
