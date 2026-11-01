<script setup lang="ts">
import {
  AGENT_LABELS,
  columnRole,
  prNumber,
  type ColumnId,
  type ReviewRemark,
  type TicketDiff,
} from '@kanbrigade/shared'
import QRCode from 'qrcode'
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { api } from '@/api/client'
import AppIcon from '@/components/AppIcon.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import DiffViewer from '@/components/DiffViewer.vue'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import StartRunMenu from '@/components/StartRunMenu.vue'
import StatusPill from '@/components/StatusPill.vue'
import TicketAttachments from '@/components/TicketAttachments.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import { useNow } from '@/composables/useNow'
import { latestApk } from '@/lib/apk'
import { attachmentMarkdown, pastedImageName } from '@/lib/attachments'
import { clock, dateTime, duration, fileSize, timeAgo } from '@/lib/format'
import { diffTotals } from '@/lib/patch'
import {
  CI_CHECK_MARKS,
  ciCheckChip,
  ciFixInstructions,
  isActive,
  modeLabel,
  PREVIEW_STATUS_CHIPS,
  previewStatusLabel,
  prStateLabel,
  roleLabel,
  roleName,
  runStatusLabel,
} from '@/lib/labels'
import { useChatStore } from '@/stores/chat'
import { useDevApksStore } from '@/stores/devApks'
import { usePreviewsStore } from '@/stores/previews'
import { useForgeStore } from '@/stores/forge'
import { useProjectsStore } from '@/stores/projects'
import { useQuestionsStore } from '@/stores/questions'
import { useRunsStore } from '@/stores/runs'
import { useSettingsStore } from '@/stores/settings'
import { useTicketsStore } from '@/stores/tickets'

const props = defineProps<{ projectId: string; ticketId: number }>()

const router = useRouter()
const isMobile = useIsMobile()
const { t } = useI18n()
const chat = useChatStore()

/** Opens the chat with this ticket attached: side panel, or its page on mobile. */
function discuss() {
  const ticketId = props.ticketId
  if (isMobile.value) {
    void router.push({
      name: 'chat',
      params: { projectId: props.projectId },
      query: { ticket: ticketId },
    })
  } else {
    chat.openPanel({ projectId: props.projectId, ticketId })
  }
}
const now = useNow()
const projects = useProjectsStore()
const tickets = useTicketsStore()
const runs = useRunsStore()
const questions = useQuestionsStore()
const forge = useForgeStore()
const devApks = useDevApksStore()
const previews = usePreviewsStore()
const settings = useSettingsStore()

const tab = ref<'description' | 'review' | 'diff' | 'frontmatter'>('description')
const error = ref<string>()
const saveStatus = ref<string>()
const diff = ref<TicketDiff>()
const diffError = ref<string>()
const diffTotal = computed(() => diffTotals(diff.value?.files ?? []))
const ignored = ref(new Set<string>())
/** The user's remarks to send back to the dev agent. */
const comment = ref('')
const reworking = ref(false)
const commentInput = useTemplateRef<HTMLTextAreaElement>('commentInput')
const startMenu = useTemplateRef<InstanceType<typeof StartRunMenu>>('startMenu')
const confirmDelete = useTemplateRef<InstanceType<typeof ConfirmDialog>>('confirmDelete')
const editor = useTemplateRef<InstanceType<typeof MarkdownEditor>>('editor')
const titleInput = useTemplateRef<HTMLInputElement>('titleInput')
/** Title being edited, `undefined` outside renaming. */
const titleDraft = ref<string>()

const project = computed(() => projects.byId(props.projectId))
const ticket = computed(() => tickets.find(props.projectId, props.ticketId))
const ticketRuns = computed(() => runs.forTicket(props.projectId, props.ticketId))
const activeRun = computed(() => ticketRuns.value.find(isActive))
const question = computed(() => questions.forTicket(props.projectId, props.ticketId))
const reviews = computed(() => runs.reviewsFor(props.projectId, props.ticketId) ?? [])
const latestReview = computed(() => reviews.value[0])
const remarks = computed(() =>
  (latestReview.value?.remarks ?? []).filter((r) => !ignored.value.has(remarkKey(r))),
)
const forgeStatus = computed(() => forge.forTicket(props.projectId, props.ticketId))
const pr = computed(() => forgeStatus.value?.number ?? prNumber(ticket.value?.prUrl))
const checks = computed(() =>
  (forgeStatus.value?.checks ?? []).filter((c) => c.state !== 'skipped'),
)
const testable = computed(() =>
  latestApk(forgeStatus.value, devApks.forTicket(props.projectId, props.ticketId)),
)
const apk = computed(() => testable.value?.apk)
const preview = computed(() => previews.forTicket(props.projectId, props.ticketId))
const previewBusy = ref(false)
const previewError = ref<string>()

/** Starts the ticket's app on the server, then opens the preview page. */
async function openPreview() {
  previewBusy.value = true
  previewError.value = undefined
  try {
    if (!preview.value) await previews.start(props.projectId, props.ticketId)
    await router.push({
      name: 'ticket-preview',
      params: { projectId: props.projectId, ticketId: props.ticketId },
    })
  } catch (e) {
    previewError.value = (e as Error).message
  } finally {
    previewBusy.value = false
  }
}

async function stopPreview() {
  previewError.value = undefined
  try {
    await previews.stop(props.projectId, props.ticketId)
  } catch (e) {
    previewError.value = (e as Error).message
  }
}
/** "build of PR #12", or "build of the dev agent (commit 1a2b3c4)". */
const apkSource = computed(() =>
  testable.value?.source === 'dev'
    ? t('ticket.apk.devBuild', { sha: testable.value.apk.sha.slice(0, 7) })
    : t('ticket.apk.prBuild', { pr: pr.value }),
)
const apkUrl = computed(() => apk.value && `${settings.publicOrigin}${apk.value.downloadPath}`)
const apkQr = ref<string>()
const refreshing = ref(false)
const forgeError = ref<string>()
/** The QR points to localhost: the phone will not reach it. */
const localOnly = computed(
  () => !settings.settings?.publicUrl && /^(localhost|127\.|\[::1\])/.test(location.hostname),
)

onMounted(() => {
  void settings.ensure().catch(() => undefined)
  // Human labels of the runs' models.
  void settings.loadModels()
})

watch(
  apkUrl,
  async (url) => {
    const svg =
      url &&
      (await QRCode.toString(url, {
        type: 'svg',
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#16181d', light: '#ffffff' },
      }))
    apkQr.value = svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : undefined
  },
  { immediate: true },
)

async function refreshForge() {
  refreshing.value = true
  forgeError.value = undefined
  try {
    await forge.refresh(props.projectId, props.ticketId)
  } catch (e) {
    forgeError.value =
      (e as { status?: number }).status === 404 ? t('ticket.noPr') : (e as Error).message
  } finally {
    refreshing.value = false
  }
}

function sendCiFailure() {
  if (forgeStatus.value) {
    startMenu.value?.open({ role: 'dev', instructions: ciFixInstructions(forgeStatus.value) })
  }
}
const role = computed(() => (ticket.value && columnRole(ticket.value.status)) ?? 'spec')

watch(
  () => [props.projectId, props.ticketId] as const,
  async ([projectId, ticketId]) => {
    error.value = tickets.takeCreationError(projectId, ticketId)
    diff.value = undefined
    try {
      await Promise.all([
        tickets.loadOne(projectId, ticketId),
        runs.loadReviews(projectId, ticketId),
        runs.load(projectId),
      ])
    } catch (e) {
      error.value = (e as Error).message
    }
  },
  { immediate: true },
)

watch(tab, async (value) => {
  if (value !== 'diff') return
  diffError.value = undefined
  try {
    diff.value = await api.ticketDiff(props.projectId, props.ticketId)
  } catch (e) {
    diffError.value = (e as Error).message
  }
})

async function saveBody(body: string) {
  saveStatus.value = t('ticket.saving')
  try {
    await tickets.update(props.projectId, props.ticketId, { body })
    saveStatus.value = undefined
  } catch (e) {
    saveStatus.value = t('ticket.notSaved')
    error.value = (e as Error).message
  }
}

async function startRename() {
  titleDraft.value = ticket.value?.title
  await nextTick()
  titleInput.value?.select()
}

async function saveTitle() {
  const title = titleDraft.value?.trim()
  titleDraft.value = undefined
  if (!title || title === ticket.value?.title) return
  error.value = undefined
  try {
    await tickets.update(props.projectId, props.ticketId, { title })
  } catch (e) {
    error.value = (e as Error).message
  }
}

/** Image pasted or file dropped in the editor: attach it, then link it at the cursor. */
async function attachFromEditor(files: File[]) {
  error.value = undefined
  saveStatus.value = t('ticket.uploading')
  try {
    const named = files.map((file) =>
      file.type.startsWith('image/')
        ? new File([file], pastedImageName(file), { type: file.type })
        : file,
    )
    const added = await tickets.addAttachments(props.projectId, props.ticketId, named)
    editor.value?.insertAtCursor(
      added
        .map((a) =>
          attachmentMarkdown(a.name, api.attachmentUrl(props.projectId, props.ticketId, a.name)),
        )
        .join('\n'),
    )
    saveStatus.value = undefined
  } catch (e) {
    saveStatus.value = t('ticket.notAttached')
    error.value = (e as Error).message
  }
}

async function setStatus(status: ColumnId) {
  try {
    await tickets.move(
      props.projectId,
      props.ticketId,
      status,
      tickets.column(props.projectId, status).length,
    )
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function cancelRun() {
  if (!activeRun.value) return
  try {
    await runs.cancel(activeRun.value.id)
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function deleteTicket() {
  await api.deleteTicket(props.projectId, props.ticketId)
  tickets.remove(props.projectId, props.ticketId)
  await router.push({ name: 'board', params: { projectId: props.projectId } })
}

function remarkKey(remark: ReviewRemark) {
  return `${remark.file}:${remark.text}`
}

/** Copies a remark of the agent into the ones sent back to dev. */
function addToComment(remark: ReviewRemark) {
  const line = `- ${remark.file ? `${remark.file} : ` : ''}${remark.text}`
  comment.value = comment.value.trim() ? `${comment.value.trimEnd()}\n${line}` : line
  ignored.value.add(remarkKey(remark))
  commentInput.value?.focus()
}

async function rework() {
  if (!comment.value.trim()) return
  reworking.value = true
  error.value = undefined
  try {
    const run = await runs.rework(props.projectId, props.ticketId, comment.value)
    comment.value = ''
    await router.push({ name: 'run', params: { runId: run.id } })
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    reworking.value = false
  }
}

const LEVEL_CHIPS: Record<ReviewRemark['level'], string> = {
  bloquant: 'chip-danger',
  suggestion: 'chip-warn',
  question: 'chip-info',
}
</script>

<template>
  <div v-if="ticket && project" class="ticket-page">
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope scope-project">{{ $t('sidebar.project') }}</span>
        <RouterLink :to="{ name: 'board', params: { projectId } }">{{ project.name }}</RouterLink>
        <span aria-hidden="true">/</span>
        <RouterLink :to="{ name: 'board', params: { projectId } }">{{
          $t('nav.board')
        }}</RouterLink>
        <span aria-hidden="true">/</span>
        <span>#{{ ticket.id }}</span>
      </nav>
      <div class="row">
        <span class="mono ticket-id">#{{ ticket.id }}</span>
        <input
          v-if="titleDraft !== undefined"
          ref="titleInput"
          v-model="titleDraft"
          class="input title-input"
          :aria-label="$t('ticket.titleLabel')"
          @keydown.enter.prevent="saveTitle"
          @keydown.esc="titleDraft = undefined"
          @blur="saveTitle"
        />
        <template v-else>
          <h1>{{ ticket.title }}</h1>
          <button
            type="button"
            class="btn btn-ghost btn-sm rename"
            :title="$t('ticket.rename')"
            :aria-label="$t('ticket.rename')"
            @click="startRename"
          >
            <AppIcon name="pencil" :size="16" :stroke-width="2" />
          </button>
        </template>
        <StatusPill :model-value="ticket.status" @update:model-value="setStatus" />
        <span class="spacer"></span>
        <button type="button" class="btn" @click="discuss">
          <AppIcon name="chat" :size="16" :stroke-width="2" />
          {{ $t('nav.chat') }}
        </button>
        <a v-if="ticket.prUrl" :href="ticket.prUrl" target="_blank" rel="noopener" class="btn">
          {{ pr ? $t('ticket.openPrNumber', { pr }) : $t('ticket.openPr') }}
        </a>
        <template v-if="activeRun">
          <RouterLink :to="{ name: 'run', params: { runId: activeRun.id } }" class="btn">
            {{ $t('ticket.seeRun') }}
          </RouterLink>
          <button type="button" class="btn btn-danger" @click="cancelRun">
            {{ $t('preview.stop') }}
          </button>
        </template>
        <button v-else type="button" class="btn" @click="startMenu?.open()">
          {{
            ticketRuns.some((r) => r.role === role)
              ? $t('ticket.restartAgent', { role: roleName(role) })
              : $t('ticket.startAgent', { role: roleName(role) })
          }}
        </button>
        <button
          v-if="ticket.status === 'review'"
          type="button"
          class="btn btn-primary"
          @click="setStatus('done')"
        >
          {{ $t('ticket.approve') }}
        </button>
        <button
          v-else-if="ticket.status === 'spec' && !activeRun"
          type="button"
          class="btn btn-primary"
          @click="setStatus('ready')"
        >
          {{ $t('ticket.approveSpec') }}
        </button>
      </div>
      <div class="mono file-meta">
        {{ project.ticketStore === 'repo' ? '.kanban' : 'tickets' }}/{{ ticket.id }}-{{
          ticket.slug
        }}.md · {{ $t('ticket.updated', { ago: timeAgo(ticket.updatedAt, now) }) }}
      </div>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    </header>

    <div class="page-body">
      <div class="page-main">
        <div role="tablist" :aria-label="$t('ticket.tabs')" class="tabs">
          <button
            type="button"
            role="tab"
            :aria-selected="tab === 'description'"
            @click="tab = 'description'"
          >
            {{ $t('editor.description') }}
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="tab === 'review'"
            @click="tab = 'review'"
          >
            {{ $t('ticket.agentReview')
            }}<template v-if="latestReview"> · {{ latestReview.remarks.length }}</template>
          </button>
          <button type="button" role="tab" :aria-selected="tab === 'diff'" @click="tab = 'diff'">
            {{ $t('ticket.diff')
            }}<template v-if="diff">
              · {{ $t('ticket.files', diff.files.length) }}
              <template v-if="diff.files.length">
                · <span class="add">+{{ diffTotal.additions }}</span>
                <span class="del">−{{ diffTotal.deletions }}</span>
              </template>
            </template>
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="tab === 'frontmatter'"
            @click="tab = 'frontmatter'"
          >
            Frontmatter
          </button>
        </div>

        <MarkdownEditor
          v-if="tab === 'description'"
          ref="editor"
          :model-value="ticket.body"
          :status="saveStatus"
          @save="saveBody"
          @attach="attachFromEditor"
        />
        <TicketAttachments
          v-if="tab === 'description'"
          :project-id="projectId"
          :ticket-id="ticket.id"
          :attachments="ticket.attachments"
        />

        <section
          v-if="(tab === 'description' && latestReview) || tab === 'review'"
          aria-labelledby="rv-title"
          class="reviews"
        >
          <div class="reviews-head">
            <h2 id="rv-title">{{ $t('ticket.agentReview') }}</h2>
            <span v-if="latestReview" class="reviews-meta">
              {{ AGENT_LABELS[latestReview.agent] }} ·
              {{ $t('ticketCard.remarks', latestReview.remarks.length) }} ·
              {{
                latestReview.remarks.some((r) => r.level === 'bloquant')
                  ? $t('ticket.someBlocking')
                  : $t('ticket.noBlocking')
              }}
            </span>
          </div>
          <p v-if="!latestReview" class="empty card">{{ $t('ticket.noReview') }}</p>
          <p v-else class="summary">{{ latestReview.summary }}</p>
          <article v-for="remark in remarks" :key="remarkKey(remark)" class="card remark">
            <div class="remark-head">
              <span class="chip" :class="LEVEL_CHIPS[remark.level]">{{
                $t(`ticket.levels.${remark.level}`)
              }}</span>
              <span v-if="remark.file" class="mono file">{{ remark.file }}</span>
            </div>
            <p>{{ remark.text }}</p>
            <div class="remark-actions">
              <button type="button" class="btn btn-md" @click="addToComment(remark)">
                {{ $t('ticket.addRemark') }}
              </button>
              <button
                type="button"
                class="btn btn-md btn-ghost"
                @click="ignored.add(remarkKey(remark))"
              >
                {{ $t('ticket.ignore') }}
              </button>
            </div>
          </article>
          <form class="card rework" @submit.prevent="rework">
            <label for="rv-comment">{{ $t('ticket.myRemarks') }}</label>
            <textarea
              id="rv-comment"
              ref="commentInput"
              v-model="comment"
              class="input"
              rows="4"
              :placeholder="$t('ticket.remarksPlaceholder')"
            ></textarea>
            <div class="remark-actions">
              <button
                type="submit"
                class="btn btn-primary btn-md"
                :disabled="!comment.trim() || reworking || Boolean(activeRun)"
                :aria-busy="reworking"
              >
                {{ $t('ticketCard.sendBack') }}
              </button>
            </div>
            <p class="hint">
              {{ activeRun ? $t('ticket.agentRunning') : $t('ticket.reworkHint') }}
            </p>
          </form>
        </section>

        <section v-if="tab === 'diff'" :aria-label="$t('ticket.diff')" class="card diff">
          <p v-if="diffError" class="empty">{{ diffError }}</p>
          <p v-else-if="!diff" class="empty">{{ $t('ticket.loadingDiff') }}</p>
          <template v-else>
            <DiffViewer :diff="diff" />
          </template>
        </section>

        <section v-if="tab === 'frontmatter'" aria-label="Frontmatter" class="card frontmatter">
          <dl class="facts">
            <dt>id</dt>
            <dd>{{ ticket.id }}</dd>
            <dt>title</dt>
            <dd>{{ ticket.title }}</dd>
            <dt>status</dt>
            <dd>{{ ticket.status }}</dd>
            <dt>position</dt>
            <dd>{{ ticket.position }}</dd>
            <dt>branch</dt>
            <dd>{{ ticket.branch ?? '—' }}</dd>
            <dt>prUrl</dt>
            <dd>{{ ticket.prUrl ?? '—' }}</dd>
            <dt>createdAt</dt>
            <dd>{{ ticket.createdAt }}</dd>
            <dt>updatedAt</dt>
            <dd>{{ ticket.updatedAt }}</dd>
          </dl>
          <button type="button" class="btn btn-danger btn-md" @click="confirmDelete?.open()">
            {{ $t('ticket.delete') }}
          </button>
        </section>
      </div>

      <aside :aria-label="$t('ticket.details')" class="page-aside">
        <RouterLink
          v-if="question"
          :to="{ name: 'run', params: { runId: question.runId } }"
          class="card pending"
        >
          <span class="pending-label"
            >{{ $t('questionForm.label') }} · {{ timeAgo(question.createdAt, now) }}</span
          >
          <span class="pending-text">{{ question.question }}</span>
          <span class="pending-cta">{{ $t('ticketCard.answer') }}</span>
        </RouterLink>

        <section class="card side">
          <h2 class="section-title">{{ $t('ticket.development') }}</h2>
          <dl class="facts">
            <dt>{{ $t('run.branch') }}</dt>
            <dd class="mono small">{{ ticket.branch ?? $t('ticket.branchLater') }}</dd>
            <dt>PR</dt>
            <dd>
              <a v-if="ticket.prUrl" :href="ticket.prUrl" target="_blank" rel="noopener">
                {{ pr ? `#${pr}` : ticket.prUrl }}</a
              ><template v-if="forgeStatus">
                · {{ prStateLabel(forgeStatus.state)
                }}{{ forgeStatus.draft ? ` · ${$t('ticketNew.draft')}` : '' }}</template
              >
              <span v-if="!ticket.prUrl" class="muted">{{ $t('ticket.prNotOpen') }}</span>
            </dd>
            <template v-if="forgeStatus">
              <dt>CI</dt>
              <dd class="ci">
                <span v-if="!checks.length" class="muted small">{{ $t('ticket.noJob') }}</span>
                <component
                  :is="check.url ? 'a' : 'span'"
                  v-for="check in checks"
                  :key="check.name"
                  :href="check.url"
                  target="_blank"
                  rel="noopener"
                  class="chip"
                  :class="ciCheckChip(check.state)"
                >
                  {{ check.name }} {{ CI_CHECK_MARKS[check.state] }}
                </component>
              </dd>
            </template>
            <dt>{{ $t('projectSettings.agents') }}</dt>
            <dd class="small">
              {{ roleLabel('spec') }} {{ AGENT_LABELS[project.defaultAgents.spec] }} ·
              {{ roleLabel('dev') }} {{ AGENT_LABELS[project.defaultAgents.dev] }} ·
              {{ roleLabel('review') }} {{ AGENT_LABELS[project.defaultAgents.review] }}
            </dd>
          </dl>
          <button
            v-if="forgeStatus?.state === 'open' && forgeStatus.ci === 'failure' && !activeRun"
            type="button"
            class="btn btn-md"
            @click="sendCiFailure"
          >
            {{ $t('ticketCard.sendBack') }}
          </button>
          <p v-if="forgeStatus?.error" class="error-text small" role="alert">
            {{ forgeStatus.error }}
          </p>
          <p v-if="forgeError" class="muted small" role="status">{{ forgeError }}</p>
          <div v-if="ticket.prUrl || ticket.branch" class="forge-foot small">
            <span v-if="forgeStatus" class="muted">
              {{ $t('ticket.forgeChecked', { ago: timeAgo(forgeStatus.checkedAt, now) }) }}
            </span>
            <button type="button" class="link-btn" :disabled="refreshing" @click="refreshForge">
              {{ refreshing ? $t('login.checking') : $t('ticket.refresh') }}
            </button>
          </div>
        </section>

        <section class="card side">
          <div class="preview-head">
            <h2 class="section-title">{{ $t('preview.title') }}</h2>
            <span v-if="preview" class="chip" :class="PREVIEW_STATUS_CHIPS[preview.status]">
              {{ previewStatusLabel(preview.status) }}
            </span>
          </div>
          <p class="muted small">{{ $t('ticket.previewHint') }}</p>
          <p v-if="preview?.status === 'error'" class="error-text small" role="alert">
            {{ preview.error }}
          </p>
          <p v-if="previewError" class="error-text small" role="alert">{{ previewError }}</p>
          <div class="preview-actions">
            <button
              type="button"
              class="btn btn-md"
              :class="{ 'btn-primary': !preview }"
              :disabled="previewBusy"
              @click="openPreview"
            >
              <AppIcon :name="preview ? 'external' : 'play'" :size="14" />
              {{ preview ? $t('ticket.open') : $t('ticket.preview') }}
            </button>
            <button v-if="preview" type="button" class="btn btn-md btn-ghost" @click="stopPreview">
              {{ $t('preview.stop') }}
            </button>
          </div>
        </section>

        <section v-if="apk && apkUrl" class="card side apk">
          <img
            v-if="apkQr"
            :src="apkQr"
            class="qr"
            width="112"
            height="112"
            :alt="$t('ticket.apk.qrAlt', { source: apkSource })"
          />
          <div class="apk-text">
            <h2>{{ $t('ticket.apk.title') }}</h2>
            <p>
              {{ apk.fileName }} · {{ apkSource }} · {{ fileSize(apk.size) }}.
              {{ $t('ticket.apk.scan') }}
            </p>
            <p class="small">{{ $t('ticket.apk.built', { date: dateTime(apk.readyAt) }) }}</p>
            <a :href="apk.downloadPath" download>{{ $t('ticket.apk.download') }}</a>
            <i18n-t
              v-if="localOnly"
              keypath="ticket.apk.localOnly"
              tag="p"
              class="muted small"
              scope="global"
            >
              <template #origin>{{ settings.publicOrigin }}</template>
              <template #settings>
                <RouterLink :to="{ name: 'settings', hash: '#mobile' }">{{
                  $t('nav.settings')
                }}</RouterLink>
              </template>
            </i18n-t>
          </div>
        </section>

        <section class="card side">
          <h2 class="section-title">{{ $t('ticket.history') }}</h2>
          <p v-if="!ticketRuns.length" class="muted small">{{ $t('ticket.noRun') }}</p>
          <RouterLink
            v-for="run in ticketRuns"
            :key="run.id"
            :to="{ name: 'run', params: { runId: run.id } }"
            class="history"
          >
            <span class="history-icon" :class="run.status" aria-hidden="true">
              {{ run.status === 'succeeded' ? '✓' : isActive(run) ? '•' : '×' }}
            </span>
            <span class="history-text">
              <span class="history-title"
                >{{ roleLabel(run.role) }} · {{ AGENT_LABELS[run.agent] }}</span
              >
              <span class="history-meta">
                <span class="mono" :title="$t('models.model')">{{
                  settings.runModelLabel(run.agent, run.model)
                }}</span>
                · {{ clock(run.startedAt ?? run.createdAt) }} ·
                {{
                  isActive(run)
                    ? runStatusLabel(run.status).toLowerCase()
                    : duration(run.startedAt, run.finishedAt)
                }}
              </span>
            </span>
            <span class="history-mode">{{ modeLabel(run.mode) }}</span>
          </RouterLink>
        </section>
      </aside>
    </div>

    <StartRunMenu ref="startMenu" :project="project" :ticket-id="ticket.id" :default-role="role" />
    <ConfirmDialog
      ref="confirmDelete"
      :title="$t('ticket.deleteTitle', { id: ticket.id })"
      :confirm-label="$t('ticket.delete')"
      :action="deleteTicket"
    >
      <p>{{ $t('ticket.deleteBody') }}</p>
    </ConfirmDialog>
  </div>
  <p v-else-if="error" class="empty error-text">{{ error }}</p>
  <p v-else class="empty">{{ $t('common.loading') }}</p>
</template>

<style scoped>
.ticket-id {
  font-size: 15px;
  color: var(--subtle);
}
.title-input {
  flex: 1 1 320px;
  font-size: 20px;
  font-weight: 700;
}
.rename {
  margin-left: -10px;
  padding: 0 8px;
  color: var(--subtle);
}
.file-meta {
  font-size: 12px;
  color: var(--subtle);
}
.tabs {
  display: flex;
  gap: 4px;
  border-bottom: 1px solid var(--border);
  overflow-x: auto;
}
.tabs button {
  flex: 0 0 auto;
  height: 40px;
  padding: 0 12px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--muted);
  font-size: 14px;
  font-weight: 500;
}
.tabs button[aria-selected='true'] {
  border-bottom-color: var(--accent);
  color: var(--text);
  font-weight: 600;
}
.reviews {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.reviews-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}
.reviews-head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}
.reviews-meta {
  font-size: 13px;
  color: var(--subtle);
}
.summary {
  margin: 0;
  font-size: 14px;
  color: var(--muted);
}
.remark {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.remark-head {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.remark p {
  margin: 0;
  font-size: 14px;
  line-height: 1.5;
}
.file {
  font-size: 12px;
  color: var(--muted);
}
.remark-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.rework {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.rework label {
  font-size: 14px;
  font-weight: 600;
}
.rework textarea {
  resize: vertical;
}
.rework .hint {
  margin: 0;
  font-size: 12px;
  color: var(--subtle);
}
.diff {
  /* Not `hidden`: a scroll container would keep the file headers from sticking. */
  overflow: clip;
}
.add {
  color: var(--ok-text);
}
.del {
  color: var(--danger);
}
.frontmatter {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  align-items: flex-start;
}
.frontmatter dt {
  font-family: var(--mono);
  font-size: 12px;
}
.side {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.small {
  font-size: 12px;
}
.muted {
  color: var(--subtle);
}
.ci {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.ci a.chip {
  text-decoration: none;
}
.forge-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.small.error-text,
p.small {
  margin: 0;
}
.link-btn {
  border: 0;
  padding: 0;
  background: none;
  color: var(--accent);
  font-size: 12px;
  font-weight: 500;
}
.link-btn:disabled {
  color: var(--subtle);
}
.preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.preview-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.preview-actions .btn {
  gap: 6px;
}
.apk {
  flex-direction: row;
  align-items: center;
  gap: 16px;
}
.qr {
  flex: 0 0 auto;
  width: 112px;
  height: 112px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: #ffffff;
}
.apk-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.apk-text h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.apk-text p {
  margin: 0;
  font-size: 13px;
  line-height: 1.45;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.apk-text a {
  font-size: 14px;
  font-weight: 500;
}
.pending {
  padding: 16px;
  border: 2px solid var(--accent);
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--text);
  text-decoration: none;
}
.pending-label {
  font-size: 12px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--accent);
}
.pending-text {
  font-size: 15px;
  font-weight: 500;
}
.pending-cta {
  color: var(--accent);
  font-weight: 600;
  font-size: 14px;
}
.history {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 48px;
  padding: 4px 8px;
  margin: 0 -8px;
  border-radius: 8px;
  color: var(--text);
  text-decoration: none;
}
.history:hover {
  background: var(--surface-subtle);
  color: var(--text);
}
.history-icon {
  width: 24px;
  height: 24px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  flex: 0 0 auto;
  background: var(--chip);
  color: var(--muted);
}
.history-icon.succeeded {
  background: var(--ok-soft);
  color: var(--ok-text);
}
.history-icon.running,
.history-icon.waiting_input,
.history-icon.queued {
  background: var(--accent-soft);
  color: var(--accent);
}
.history-icon.failed,
.history-icon.interrupted {
  background: var(--danger-soft);
  color: var(--danger);
}
.history-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.history-title {
  font-size: 14px;
  font-weight: 500;
}
.history-meta,
.history-mode {
  font-size: 12px;
  color: var(--subtle);
}
</style>
