<script setup lang="ts">
import { AGENT_LABELS } from '@kanbrigade/shared'
import { computed, onMounted } from 'vue'
import QuestionForm from '@/components/QuestionForm.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import { useNow } from '@/composables/useNow'
import { timeAgo } from '@/lib/format'
import { failedChecks, roleLabel, roleName, subjectRef } from '@/lib/labels'
import { useForgeStore } from '@/stores/forge'
import { useQuestionsStore } from '@/stores/questions'
import { useRunsStore } from '@/stores/runs'

const isMobile = useIsMobile()
const now = useNow()
const questions = useQuestionsStore()
const runs = useRunsStore()
const forge = useForgeStore()

onMounted(() => {
  void questions.load()
  void runs.load()
})

/** Recent activity: finished runs. */
const recent = computed(() => runs.all.filter((r) => r.finishedAt).slice(0, 6))

/** Open PRs to test (APK ready) or to fix (CI failed). */
const builds = computed(() =>
  forge.all
    .filter((s) => s.state === 'open' && (s.apk || s.ci === 'failure'))
    .map((s) => ({ ...s, at: s.apk?.readyAt ?? s.checkedAt }))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 4),
)
</script>

<template>
  <div>
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope">{{ $t('sidebar.allProjects') }}</span>
      </nav>
      <h1>{{ $t('nav.questions') }}</h1>
    </header>
    <div class="body">
      <p v-if="!questions.pending.length" class="card empty">
        {{ $t('questions.empty') }}
      </p>
      <article v-for="question in questions.pending" :key="question.id" class="item">
        <div class="item-head">
          <span>
            <RouterLink :to="{ name: 'run', params: { runId: question.runId } }" class="mono">
              {{ subjectRef(question.subject) }}
            </RouterLink>
            · {{ $t('questions.agent', { role: roleName(question.role) }) }} ·
            {{ AGENT_LABELS[question.agent] }}
          </span>
          <span>{{ timeAgo(question.createdAt, now) }}</span>
        </div>
        <div class="item-title">{{ question.ticketTitle }}</div>
        <QuestionForm :question="question" :compact="isMobile" />
      </article>

      <h2 v-if="recent.length || builds.length" class="section-title">
        {{ $t('questions.recent') }}
      </h2>
      <div v-for="build in builds" :key="`${build.projectId}:${build.ticketId}`" class="card build">
        <RouterLink
          :to="{ name: 'ticket', params: { projectId: build.projectId, ticketId: build.ticketId } }"
          class="build-text"
        >
          <span class="small">
            <span class="mono">#{{ build.ticketId }}</span> · PR #{{ build.number }}
            <template v-if="build.ci === 'success'"> · {{ $t('ci.success') }}</template>
          </span>
          <span v-if="build.ci === 'failure'" class="recent-text failure">
            {{ $t('ci.failure')
            }}<template v-if="failedChecks(build).length">
              — {{ failedChecks(build).join(', ') }}</template
            >
          </span>
          <span v-else class="recent-text">{{ $t('questions.apkReady') }}</span>
        </RouterLink>
        <a
          v-if="build.apk && build.ci !== 'failure'"
          :href="build.apk.downloadPath"
          class="btn btn-lg"
          download
          >{{ $t('devTools.install') }}</a
        >
      </div>
      <RouterLink
        v-for="run in recent"
        :key="run.id"
        :to="{ name: 'run', params: { runId: run.id } }"
        class="card recent"
      >
        <span class="small">
          <span class="mono">{{ subjectRef(run.subject) }}</span> · {{ roleLabel(run.role) }} ·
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
.build {
  padding: 12px 16px;
  display: flex;
  align-items: center;
  gap: 12px;
}
.build-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--text);
  text-decoration: none;
}
.failure {
  color: var(--danger);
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
