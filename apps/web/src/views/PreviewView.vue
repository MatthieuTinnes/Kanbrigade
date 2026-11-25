<script setup lang="ts">
import type { ConsoleLevel, PreviewServerMessage } from '@kanbrigade/shared'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import BrowserScreen from '@/components/BrowserScreen.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import { PREVIEW_STATUS_CHIPS, previewStatusLabel } from '@/lib/labels'
import { usePreviewsStore } from '@/stores/previews'
import { useProjectsStore } from '@/stores/projects'
import { useTicketsStore } from '@/stores/tickets'
import { errorText } from '@/lib/errors'

const props = defineProps<{ projectId: string; ticketId: number }>()

const LOG_LIMIT = 200_000
const CONSOLE_LIMIT = 500

const router = useRouter()
const isMobile = useIsMobile()
const coarse = window.matchMedia('(pointer: coarse)').matches
const projects = useProjectsStore()
const tickets = useTicketsStore()
const previews = usePreviewsStore()
const screen = useTemplateRef<InstanceType<typeof BrowserScreen>>('screen')
const logBox = useTemplateRef<HTMLPreElement>('logBox')

const project = computed(() => projects.byId(props.projectId))
const ticket = computed(() => tickets.find(props.projectId, props.ticketId))
const preview = computed(() => previews.forTicket(props.projectId, props.ticketId))
const status = computed(() => preview.value?.status ?? 'stopped')
const active = computed(() => status.value !== 'stopped')
const pending = computed(() => status.value === 'installing' || status.value === 'starting')
const statusLabel = computed(() => previewStatusLabel(status.value))

const ticketRoute = computed(() => ({
  name: 'ticket' as const,
  params: { projectId: props.projectId, ticketId: props.ticketId },
}))
const ticketHref = computed(() => router.resolve(ticketRoute.value).href)

/** Back to the ticket: through the history when the ticket opened this page, not one more entry. */
function leave(event: MouseEvent) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  const back: unknown = window.history.state?.back
  if (back === router.resolve(ticketRoute.value).fullPath) router.back()
  else void router.push(ticketRoute.value)
}

/** Phone emulation: always on a phone, chosen on a computer. */
const phoneMode = ref(isMobile.value)
const mobile = computed(() => isMobile.value || phoneMode.value)

const logs = ref('')
const consoleEntries = ref<{ level: ConsoleLevel; text: string }[]>([])
const errorCount = computed(() => consoleEntries.value.filter((e) => e.level === 'error').length)
const panel = ref<'console' | 'logs'>('logs')
/** Collapsed on a phone: the screen takes the room. */
const panelOpen = ref(!isMobile.value)
const address = ref('')
const editingAddress = ref(false)
const notice = ref<string>()
/** The server's browser could not open the app. */
const browserError = ref<string>()
const actionError = ref<string>()
const busy = ref(false)

watch(
  () => [props.projectId, props.ticketId] as const,
  ([projectId, ticketId]) => {
    void tickets.loadOne(projectId, ticketId).catch(() => undefined)
    void previews.load().catch(() => undefined)
  },
  { immediate: true },
)

// The app answers: the browser's console is the more useful panel from now on.
watch(status, (value, previous) => {
  if (value === 'running' && previous !== 'running') panel.value = 'console'
  if (value === 'installing' || value === 'error') panel.value = 'logs'
})

function onOpen() {
  logs.value = ''
  consoleEntries.value = []
  browserError.value = undefined
}

function onMessage(message: PreviewServerMessage) {
  switch (message.type) {
    case 'log':
      logs.value = (logs.value + message.text).slice(-LOG_LIMIT)
      void scrollLogs()
      return
    case 'console':
      consoleEntries.value.push({ level: message.level, text: message.text })
      if (consoleEntries.value.length > CONSOLE_LIMIT) consoleEntries.value.shift()
      return
    case 'page':
      if (!editingAddress.value) address.value = message.page.url
      return
    case 'preview':
      previews.upsert(message.preview)
      return
    case 'unavailable':
      browserError.value = errorText(message.error)
      return
    case 'error':
      notice.value = errorText(message.error)
      setTimeout(() => (notice.value = undefined), 6000)
      return
  }
}

async function scrollLogs() {
  const box = logBox.value
  const atBottom = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 40
  await nextTick()
  if (atBottom && logBox.value) logBox.value.scrollTop = logBox.value.scrollHeight
}

function go() {
  editingAddress.value = false
  if (address.value.trim()) screen.value?.navigate(address.value)
}

async function act(job: () => Promise<void>) {
  busy.value = true
  actionError.value = undefined
  try {
    await job()
  } catch (e) {
    actionError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

const start = () => act(() => previews.start(props.projectId, props.ticketId))
const stop = () => act(() => previews.stop(props.projectId, props.ticketId))
const restart = () =>
  act(async () => {
    await previews.stop(props.projectId, props.ticketId)
    await previews.start(props.projectId, props.ticketId)
  })

const CONSOLE_MARKS: Record<ConsoleLevel, string> = {
  debug: '·',
  info: 'i',
  log: '›',
  warning: '!',
  error: '×',
}
</script>

<template>
  <div class="preview-page">
    <header class="topbar">
      <a :href="ticketHref" class="btn btn-sm exit" :title="$t('preview.leaveHint')" @click="leave">
        <AppIcon name="chevron-left" :size="16" />
        {{ isMobile ? $t('preview.ticketShort') : $t('preview.backToTicket') }}
      </a>
      <div class="heading">
        <nav v-if="!isMobile" :aria-label="$t('common.breadcrumb')" class="context">
          <RouterLink :to="{ name: 'board', params: { projectId } }">{{
            project?.name ?? projectId
          }}</RouterLink>
          <span aria-hidden="true">·</span>
          <span>#{{ ticketId }}</span>
          <span aria-hidden="true">·</span>
          <span>{{ $t('preview.title') }}</span>
        </nav>
        <h1 :title="ticket?.title">
          {{ ticket?.title ?? $t('preview.ticket', { id: ticketId }) }}
        </h1>
      </div>
      <span class="chip status" :class="PREVIEW_STATUS_CHIPS[status]" :title="statusLabel">
        <span class="dot" :class="{ pulse: pending }" aria-hidden="true"></span>
        <span :class="{ 'visually-hidden': isMobile }">{{ statusLabel }}</span>
      </span>
      <div class="actions">
        <div v-if="!isMobile" role="group" :aria-label="$t('preview.device')" class="segmented">
          <button type="button" :aria-pressed="!phoneMode" @click="phoneMode = false">
            <AppIcon name="monitor" :size="15" /> {{ $t('preview.computer') }}
          </button>
          <button type="button" :aria-pressed="phoneMode" @click="phoneMode = true">
            <AppIcon name="phone" :size="15" /> {{ $t('preview.phone') }}
          </button>
        </div>
        <template v-if="active">
          <button
            v-if="!isMobile"
            type="button"
            class="btn btn-sm"
            :disabled="busy"
            @click="restart"
          >
            <AppIcon name="refresh" :size="14" /> {{ $t('preview.restart') }}
          </button>
          <button
            type="button"
            class="btn btn-sm btn-danger"
            :class="{ icon: isMobile }"
            :aria-label="$t('preview.stop')"
            :title="$t('preview.stop')"
            :disabled="busy"
            @click="stop"
          >
            <AppIcon name="stop" :size="14" />
            <template v-if="!isMobile">{{ $t('preview.stop') }}</template>
          </button>
        </template>
        <button v-else type="button" class="btn btn-sm btn-primary" :disabled="busy" @click="start">
          <AppIcon name="play" :size="14" /> {{ $t('startRun.start') }}
        </button>
      </div>
    </header>
    <p v-if="actionError" class="action-error error-text" role="alert">{{ actionError }}</p>

    <div class="toolbar">
      <button
        type="button"
        class="btn btn-sm btn-ghost icon"
        :aria-label="$t('preview.back')"
        :title="$t('preview.back')"
        :disabled="!screen?.page?.canGoBack"
        @click="screen?.back()"
      >
        <AppIcon name="arrow-left" :size="16" />
      </button>
      <button
        type="button"
        class="btn btn-sm btn-ghost icon"
        :aria-label="$t('preview.forward')"
        :title="$t('preview.forward')"
        :disabled="!screen?.page?.canGoForward"
        @click="screen?.forward()"
      >
        <AppIcon name="arrow-right" :size="16" />
      </button>
      <button
        type="button"
        class="btn btn-sm btn-ghost icon"
        :aria-label="$t('preview.reload')"
        :title="$t('preview.reload')"
        :disabled="status !== 'running'"
        @click="screen?.reload()"
      >
        <AppIcon name="refresh" :size="16" />
      </button>
      <form class="address" @submit.prevent="go">
        <input
          v-model="address"
          class="input mono"
          type="text"
          inputmode="url"
          :aria-label="$t('preview.address')"
          placeholder="/"
          :disabled="status !== 'running'"
          @focus="editingAddress = true"
          @blur="editingAddress = false"
        />
      </form>
      <button
        v-if="coarse"
        type="button"
        class="btn btn-sm"
        :disabled="status !== 'running'"
        @click="screen?.showKeyboard()"
      >
        {{ $t('preview.keyboard') }}
      </button>
    </div>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>

    <div class="body" :class="{ 'panel-open': panelOpen }">
      <BrowserScreen
        ref="screen"
        :project-id="projectId"
        :ticket-id="ticketId"
        :active="active"
        :mobile="mobile"
        @open="onOpen"
        @message="onMessage"
      >
        <template #overlay="{ state, takenOver, hasFrame }">
          <template v-if="status === 'stopped'">
            <p>{{ $t('preview.stopped') }}</p>
            <button type="button" class="btn btn-primary" :disabled="busy" @click="start">
              <AppIcon name="play" :size="14" /> {{ $t('preview.start') }}
            </button>
            <p class="small">{{ $t('preview.startHint') }}</p>
          </template>
          <template v-else-if="status === 'error'">
            <p v-if="preview?.error" class="error-text">{{ errorText(preview.error) }}</p>
            <button type="button" class="btn" :disabled="busy" @click="start">
              {{ $t('common.retry') }}
            </button>
            <i18n-t keypath="preview.errorHint" tag="p" class="small" scope="global">
              <template #settings>
                <RouterLink
                  :to="{ name: 'project-settings', params: { projectId }, hash: '#preview' }"
                  >{{ $t('preview.projectSettings') }}</RouterLink
                >
              </template>
            </i18n-t>
          </template>
          <template v-else-if="browserError && status === 'running'">
            <p class="error-text">{{ browserError }}</p>
            <button type="button" class="btn" @click="screen?.retry()">
              {{ $t('common.retry') }}
            </button>
          </template>
          <template v-else-if="takenOver">
            <p>{{ $t('preview.takenOver') }}</p>
            <button type="button" class="btn" @click="screen?.reconnect()">
              {{ $t('preview.showHere') }}
            </button>
          </template>
          <p v-else-if="status === 'installing'">{{ $t('preview.installing') }}</p>
          <p v-else-if="status === 'starting'">{{ $t('preview.starting') }}</p>
          <p v-else-if="state !== 'open'">{{ $t('preview.connecting') }}</p>
          <p v-else-if="!hasFrame">{{ $t('preview.opening') }}</p>
        </template>
      </BrowserScreen>

      <aside class="side-panel" :aria-label="$t('preview.panel')">
        <div class="side-head">
          <div role="tablist" class="panel-tabs">
            <button
              type="button"
              role="tab"
              :aria-selected="panel === 'console'"
              @click="((panel = 'console'), (panelOpen = true))"
            >
              {{ $t('preview.console') }}
              <span v-if="errorCount" class="chip chip-danger count">{{ errorCount }}</span>
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="panel === 'logs'"
              @click="((panel = 'logs'), (panelOpen = true))"
            >
              {{ $t('preview.server') }}
            </button>
          </div>
          <button
            type="button"
            class="btn btn-sm btn-ghost icon"
            :aria-label="panelOpen ? $t('preview.collapse') : $t('preview.expand')"
            :aria-expanded="panelOpen"
            @click="panelOpen = !panelOpen"
          >
            <AppIcon
              :name="isMobile ? 'chevrons' : panelOpen ? 'panel-collapse' : 'panel-expand'"
              :size="16"
            />
          </button>
        </div>
        <template v-if="panelOpen">
          <ol v-if="panel === 'console'" class="console" aria-live="polite">
            <li v-if="!consoleEntries.length" class="muted none">
              {{ $t('preview.emptyConsole') }}
            </li>
            <li v-for="(entry, i) in consoleEntries" :key="i" :class="entry.level">
              <span class="mark" aria-hidden="true">{{ CONSOLE_MARKS[entry.level] }}</span>
              <span class="text">{{ entry.text }}</span>
            </li>
          </ol>
          <pre v-else ref="logBox" class="logs">{{ logs || $t('preview.noOutput') }}</pre>
        </template>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.preview-page {
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
}
.topbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 56px;
  padding: 8px 16px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
}
.exit {
  flex: 0 0 auto;
  padding-left: 8px;
}
.heading {
  flex: 0 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding-left: 12px;
  border-left: 1px solid var(--border);
}
.context {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 12px;
  color: var(--subtle);
  white-space: nowrap;
}
.context a {
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--muted);
  text-decoration: none;
}
.context a:hover {
  color: var(--text);
  text-decoration: underline;
}
.heading h1 {
  margin: 0;
  overflow: hidden;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.status {
  flex: 0 0 auto;
}
.status .dot {
  width: 7px;
  height: 7px;
}
.status .dot.pulse {
  animation: preview-pulse 1.4s ease-in-out infinite;
}
@keyframes preview-pulse {
  50% {
    opacity: 0.3;
  }
}
@media (prefers-reduced-motion: reduce) {
  .status .dot.pulse {
    animation: none;
  }
}
.actions {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.action-error {
  margin: 0;
  padding: 6px 16px;
  background: var(--danger-soft);
  font-size: 13px;
}
.segmented button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.toolbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 6px 16px;
  background: var(--surface-subtle);
  border-bottom: 1px solid var(--border);
}
.icon {
  width: 32px;
  padding: 0;
  justify-content: center;
}
.address {
  flex: 1 1 auto;
  min-width: 0;
  margin-left: 6px;
}
.address .input {
  width: 100%;
  height: 32px;
  padding: 0 14px;
  border-radius: 999px;
  background: var(--surface);
  font-size: 13px;
}
.notice {
  margin: 0;
  padding: 6px 16px;
  background: var(--warn-soft);
  color: var(--warn-text);
  font-size: 13px;
}
.body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
}
.side-panel {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-left: 1px solid var(--border);
  background: var(--surface);
}
.panel-open .side-panel {
  flex-basis: min(420px, 36vw);
}
.side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px 6px 12px;
  border-bottom: 1px solid var(--border);
}
.body:not(.panel-open) .side-head {
  border-bottom: 0;
}
.panel-tabs {
  display: flex;
  gap: 4px;
}
.panel-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 13px;
  font-weight: 500;
}
.panel-tabs button[aria-selected='true'] {
  background: var(--surface-subtle);
  color: var(--text);
}
.count {
  padding: 1px 6px;
  font-size: 11px;
}
.console,
.logs {
  flex: 1 1 auto;
  min-height: 0;
  margin: 0;
  overflow: auto;
  font-family: var(--mono);
  font-size: 12px;
  line-height: 1.5;
}
.console {
  padding: 4px 0;
  list-style: none;
}
.console li {
  display: flex;
  gap: 8px;
  padding: 3px 12px;
  border-bottom: 1px solid var(--border-soft);
}
.console .mark {
  flex: 0 0 10px;
  color: var(--subtle);
}
.console .text {
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.console .warning {
  background: var(--warn-soft);
  color: var(--warn-text);
}
.console .error {
  background: var(--danger-soft);
  color: var(--danger);
}
.console .debug {
  color: var(--subtle);
}
.console .none {
  border: 0;
  font-family: inherit;
}
.logs {
  padding: 8px 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: #16181d;
  color: #e6e8eb;
}
.small {
  margin: 0;
  font-size: 12px;
}

@media (max-width: 720px) {
  .topbar {
    gap: 8px;
    min-height: 52px;
    padding: 6px 12px;
  }
  .heading {
    flex: 1 1 auto;
    padding-left: 8px;
  }
  .actions {
    margin-left: 0;
  }
  /* Only the dot on a phone: the label stays for screen readers and in the tooltip. */
  .status {
    padding: 0;
    border: 0;
    background: transparent;
  }
  .status .dot {
    width: 10px;
    height: 10px;
  }
  .toolbar,
  .notice,
  .action-error {
    padding-left: 12px;
    padding-right: 12px;
  }
  .body {
    flex-direction: column;
  }
  .side-panel {
    border-left: 0;
    border-top: 1px solid var(--border);
  }
  .panel-open .side-panel {
    flex-basis: 38%;
  }
}
</style>
