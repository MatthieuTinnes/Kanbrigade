<script setup lang="ts">
import {
  AGENT_LABELS,
  columnRole,
  prNumber,
  ROLE_LABELS,
  type ColumnId,
  type ReviewRemark,
  type TicketDiff,
} from '@kanbrigade/shared'
import QRCode from 'qrcode'
import { computed, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '@/api/client'
import AppIcon from '@/components/AppIcon.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import MarkdownEditor from '@/components/MarkdownEditor.vue'
import StartRunMenu from '@/components/StartRunMenu.vue'
import StatusPill from '@/components/StatusPill.vue'
import TicketAttachments from '@/components/TicketAttachments.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import { useNow } from '@/composables/useNow'
import { latestApk } from '@/lib/apk'
import { attachmentMarkdown, pastedImageName } from '@/lib/attachments'
import { clock, dateTime, duration, plural, timeAgo } from '@/lib/format'
import {
  CI_CHECK_MARKS,
  ciCheckChip,
  ciFixInstructions,
  fileSize,
  isActive,
  MODE_LABELS,
  PR_STATE_LABELS,
  PREVIEW_STATUS_CHIPS,
  PREVIEW_STATUS_LABELS,
  RUN_STATUS_LABELS,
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
const ignored = ref(new Set<string>())
/** Remarques de l'utilisateur à renvoyer à l'agent dev. */
const comment = ref('')
const reworking = ref(false)
const commentInput = useTemplateRef<HTMLTextAreaElement>('commentInput')
const startMenu = useTemplateRef<InstanceType<typeof StartRunMenu>>('startMenu')
const confirmDelete = useTemplateRef<InstanceType<typeof ConfirmDialog>>('confirmDelete')
const editor = useTemplateRef<InstanceType<typeof MarkdownEditor>>('editor')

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
/** « build de la PR #12 », ou « build de l'agent dev (commit 1a2b3c4) ». */
const apkSource = computed(() =>
  testable.value?.source === 'dev'
    ? `build de l’agent dev (commit ${testable.value.apk.sha.slice(0, 7)})`
    : `build de la PR #${pr.value}`,
)
const apkUrl = computed(() => apk.value && `${settings.publicOrigin}${apk.value.downloadPath}`)
const apkQr = ref<string>()
const refreshing = ref(false)
const forgeError = ref<string>()
/** Le QR pointe vers localhost : le téléphone ne pourra pas le joindre. */
const localOnly = computed(
  () => !settings.settings?.publicUrl && /^(localhost|127\.|\[::1\])/.test(location.hostname),
)

onMounted(() => void settings.ensure().catch(() => undefined))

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
      (e as { status?: number }).status === 404
        ? 'Aucune PR trouvée pour cette branche.'
        : (e as Error).message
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
  saveStatus.value = 'enregistrement…'
  try {
    await tickets.update(props.projectId, props.ticketId, { body })
    saveStatus.value = undefined
  } catch (e) {
    saveStatus.value = 'non enregistré'
    error.value = (e as Error).message
  }
}

/** Image pasted or file dropped in the editor: attach it, then link it at the cursor. */
async function attachFromEditor(files: File[]) {
  error.value = undefined
  saveStatus.value = 'envoi du fichier…'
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
    saveStatus.value = 'fichier non joint'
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

/** Reprend une remarque de l'agent dans celles renvoyées au dev. */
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
      <nav aria-label="Fil d’Ariane" class="breadcrumb">
        <span class="scope scope-project">Projet</span>
        <RouterLink :to="{ name: 'board', params: { projectId } }">{{ project.name }}</RouterLink>
        <span aria-hidden="true">/</span>
        <RouterLink :to="{ name: 'board', params: { projectId } }">Tableau</RouterLink>
        <span aria-hidden="true">/</span>
        <span>#{{ ticket.id }}</span>
      </nav>
      <div class="row">
        <span class="mono ticket-id">#{{ ticket.id }}</span>
        <h1>{{ ticket.title }}</h1>
        <StatusPill :model-value="ticket.status" @update:model-value="setStatus" />
        <span class="spacer"></span>
        <button type="button" class="btn" @click="discuss">
          <AppIcon name="chat" :size="16" :stroke-width="2" />
          Discuter
        </button>
        <a v-if="ticket.prUrl" :href="ticket.prUrl" target="_blank" rel="noopener" class="btn">
          Ouvrir la PR{{ pr ? ` #${pr}` : '' }}
        </a>
        <template v-if="activeRun">
          <RouterLink :to="{ name: 'run', params: { runId: activeRun.id } }" class="btn">
            Voir l’exécution
          </RouterLink>
          <button type="button" class="btn btn-danger" @click="cancelRun">Arrêter</button>
        </template>
        <button v-else type="button" class="btn" @click="startMenu?.open()">
          {{ ticketRuns.some((r) => r.role === role) ? 'Relancer' : 'Lancer' }} l’agent
          {{ ROLE_LABELS[role].toLowerCase() }}
        </button>
        <button
          v-if="ticket.status === 'review'"
          type="button"
          class="btn btn-primary"
          @click="setStatus('done')"
        >
          Valider
        </button>
        <button
          v-else-if="ticket.status === 'spec' && !activeRun"
          type="button"
          class="btn btn-primary"
          @click="setStatus('ready')"
        >
          Valider la spec
        </button>
      </div>
      <div class="mono file-meta">
        {{ project.ticketStore === 'repo' ? '.kanban' : 'tickets' }}/{{ ticket.id }}-{{
          ticket.slug
        }}.md · modifié {{ timeAgo(ticket.updatedAt, now) }}
      </div>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    </header>

    <div class="page-body">
      <div class="page-main">
        <div role="tablist" aria-label="Contenu du ticket" class="tabs">
          <button
            type="button"
            role="tab"
            :aria-selected="tab === 'description'"
            @click="tab = 'description'"
          >
            Description
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="tab === 'review'"
            @click="tab = 'review'"
          >
            Review de l’agent<template v-if="latestReview">
              · {{ latestReview.remarks.length }}</template
            >
          </button>
          <button type="button" role="tab" :aria-selected="tab === 'diff'" @click="tab = 'diff'">
            Diff<template v-if="diff"> · {{ plural(diff.files.length, 'fichier') }}</template>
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
            <h2 id="rv-title">Review de l’agent</h2>
            <span v-if="latestReview" class="reviews-meta">
              {{ AGENT_LABELS[latestReview.agent] }} ·
              {{ plural(latestReview.remarks.length, 'remarque') }} ·
              {{
                latestReview.remarks.some((r) => r.level === 'bloquant')
                  ? 'dont bloquantes'
                  : 'aucune bloquante'
              }}
            </span>
          </div>
          <p v-if="!latestReview" class="empty card">Pas encore de review de l’agent.</p>
          <p v-else class="summary">{{ latestReview.summary }}</p>
          <article v-for="remark in remarks" :key="remarkKey(remark)" class="card remark">
            <div class="remark-head">
              <span class="chip" :class="LEVEL_CHIPS[remark.level]">{{ remark.level }}</span>
              <span v-if="remark.file" class="mono file">{{ remark.file }}</span>
            </div>
            <p>{{ remark.text }}</p>
            <div class="remark-actions">
              <button type="button" class="btn btn-md" @click="addToComment(remark)">
                Ajouter à mes remarques
              </button>
              <button
                type="button"
                class="btn btn-md btn-ghost"
                @click="ignored.add(remarkKey(remark))"
              >
                Ignorer
              </button>
            </div>
          </article>
          <form class="card rework" @submit.prevent="rework">
            <label for="rv-comment">Mes remarques pour l’agent dev</label>
            <textarea
              id="rv-comment"
              ref="commentInput"
              v-model="comment"
              class="input"
              rows="4"
              placeholder="Ce qu’il faut corriger, fichier et ligne si besoin…"
            ></textarea>
            <div class="remark-actions">
              <button
                type="submit"
                class="btn btn-primary btn-md"
                :disabled="!comment.trim() || reworking || Boolean(activeRun)"
                :aria-busy="reworking"
              >
                Renvoyer à l’agent dev
              </button>
            </div>
            <p class="hint">
              {{
                activeRun
                  ? 'Un agent tourne déjà sur ce ticket.'
                  : 'Le ticket repasse en Dev ; l’agent corrige sur la même branche et met la PR à jour.'
              }}
            </p>
          </form>
        </section>

        <section v-if="tab === 'diff'" aria-label="Diff" class="card diff">
          <p v-if="diffError" class="empty">{{ diffError }}</p>
          <p v-else-if="!diff" class="empty">Chargement du diff…</p>
          <template v-else>
            <div class="diff-head mono">{{ diff.base }} … {{ diff.branch }}</div>
            <ul class="diff-files">
              <li v-for="file in diff.files" :key="file.path" class="mono">
                <span>{{ file.path }}</span>
                <span class="add">+{{ file.additions }}</span>
                <span class="del">−{{ file.deletions }}</span>
              </li>
            </ul>
            <pre class="patch mono">{{ diff.patch || 'Aucune modification.' }}</pre>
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
            Supprimer le ticket
          </button>
        </section>
      </div>

      <aside aria-label="Détails" class="page-aside">
        <RouterLink
          v-if="question"
          :to="{ name: 'run', params: { runId: question.runId } }"
          class="card pending"
        >
          <span class="pending-label"
            >Question de l’agent · {{ timeAgo(question.createdAt, now) }}</span
          >
          <span class="pending-text">{{ question.question }}</span>
          <span class="pending-cta">Répondre</span>
        </RouterLink>

        <section class="card side">
          <h2 class="section-title">Développement</h2>
          <dl class="facts">
            <dt>Branche</dt>
            <dd class="mono small">{{ ticket.branch ?? 'créée au lancement de l’agent' }}</dd>
            <dt>PR</dt>
            <dd>
              <a v-if="ticket.prUrl" :href="ticket.prUrl" target="_blank" rel="noopener">
                {{ pr ? `#${pr}` : ticket.prUrl }}</a
              ><template v-if="forgeStatus">
                · {{ PR_STATE_LABELS[forgeStatus.state]
                }}{{ forgeStatus.draft ? ' · brouillon' : '' }}</template
              >
              <span v-if="!ticket.prUrl" class="muted">pas encore ouverte</span>
            </dd>
            <template v-if="forgeStatus">
              <dt>CI</dt>
              <dd class="ci">
                <span v-if="!checks.length" class="muted small">aucun job sur ce commit</span>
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
            <dt>Agents</dt>
            <dd class="small">
              Spec {{ AGENT_LABELS[project.defaultAgents.spec] }} · Dev
              {{ AGENT_LABELS[project.defaultAgents.dev] }} · Review
              {{ AGENT_LABELS[project.defaultAgents.review] }}
            </dd>
          </dl>
          <button
            v-if="forgeStatus?.state === 'open' && forgeStatus.ci === 'failure' && !activeRun"
            type="button"
            class="btn btn-md"
            @click="sendCiFailure"
          >
            Renvoyer à l’agent dev
          </button>
          <p v-if="forgeStatus?.error" class="error-text small" role="alert">
            {{ forgeStatus.error }}
          </p>
          <p v-if="forgeError" class="muted small" role="status">{{ forgeError }}</p>
          <div v-if="ticket.prUrl || ticket.branch" class="forge-foot small">
            <span v-if="forgeStatus" class="muted">
              Forge vérifiée {{ timeAgo(forgeStatus.checkedAt, now) }}
            </span>
            <button type="button" class="link-btn" :disabled="refreshing" @click="refreshForge">
              {{ refreshing ? 'Vérification…' : 'Actualiser' }}
            </button>
          </div>
        </section>

        <section class="card side">
          <div class="preview-head">
            <h2 class="section-title">Prévisualisation</h2>
            <span v-if="preview" class="chip" :class="PREVIEW_STATUS_CHIPS[preview.status]">
              {{ PREVIEW_STATUS_LABELS[preview.status] }}
            </span>
          </div>
          <p class="muted small">
            L’application lancée sur le serveur depuis le worktree du ticket, affichée par le
            navigateur du serveur.
          </p>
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
              {{ preview ? 'Ouvrir' : 'Prévisualiser' }}
            </button>
            <button v-if="preview" type="button" class="btn btn-md btn-ghost" @click="stopPreview">
              Arrêter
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
            :alt="`QR code vers l’APK, ${apkSource}`"
          />
          <div class="apk-text">
            <h2>APK de test</h2>
            <p>
              {{ apk.fileName }} · {{ apkSource }} · {{ fileSize(apk.size) }}. Scannez depuis le
              téléphone.
            </p>
            <p class="small">Construit le {{ dateTime(apk.readyAt) }}</p>
            <a :href="apk.downloadPath" download>Télécharger l’APK</a>
            <p v-if="localOnly" class="muted small">
              Le QR pointe vers {{ settings.publicOrigin }}, injoignable depuis le téléphone :
              renseignez l’adresse du serveur dans
              <RouterLink :to="{ name: 'settings', hash: '#mobile' }">Réglages</RouterLink>.
            </p>
          </div>
        </section>

        <section class="card side">
          <h2 class="section-title">Historique des exécutions</h2>
          <p v-if="!ticketRuns.length" class="muted small">Aucune exécution pour l’instant.</p>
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
                >{{ ROLE_LABELS[run.role] }} · {{ AGENT_LABELS[run.agent] }}</span
              >
              <span class="history-meta">
                {{ clock(run.startedAt ?? run.createdAt) }} ·
                {{
                  isActive(run)
                    ? RUN_STATUS_LABELS[run.status].toLowerCase()
                    : duration(run.startedAt, run.finishedAt)
                }}
              </span>
            </span>
            <span class="history-mode">{{ MODE_LABELS[run.mode] }}</span>
          </RouterLink>
        </section>
      </aside>
    </div>

    <StartRunMenu ref="startMenu" :project="project" :ticket-id="ticket.id" :default-role="role" />
    <ConfirmDialog
      ref="confirmDelete"
      :title="`Supprimer le ticket #${ticket.id} ?`"
      confirm-label="Supprimer le ticket"
      :action="deleteTicket"
    >
      <p>Son fichier markdown sera effacé.</p>
    </ConfirmDialog>
  </div>
  <p v-else-if="error" class="empty error-text">{{ error }}</p>
  <p v-else class="empty">Chargement…</p>
</template>

<style scoped>
.ticket-id {
  font-size: 15px;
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
  overflow: hidden;
}
.diff-head {
  padding: 10px 16px;
  font-size: 12px;
  color: var(--subtle);
  border-bottom: 1px solid var(--border-soft);
}
.diff-files {
  list-style: none;
  margin: 0;
  padding: 8px 16px;
  font-size: 12px;
  border-bottom: 1px solid var(--border-soft);
}
.diff-files li {
  display: flex;
  gap: 10px;
  padding: 2px 0;
}
.diff-files li span:first-child {
  flex: 1;
  overflow-wrap: anywhere;
}
.add {
  color: var(--ok-text);
}
.del {
  color: var(--danger);
}
.patch {
  margin: 0;
  padding: 16px;
  font-size: 12px;
  line-height: 1.5;
  overflow-x: auto;
  max-height: 640px;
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
