<script setup lang="ts">
import {
  AGENT_LABELS,
  effortFor,
  parseMentions,
  type Effort,
  type HarnessId,
} from '@kanbrigade/shared'
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppIcon, { type IconName } from './AppIcon.vue'
import ChatThread from './ChatThread.vue'
import ConversationActions from './ConversationActions.vue'
import ConversationRow from './ConversationRow.vue'
import ConversationSwitcher from './ConversationSwitcher.vue'
import MentionTextarea from './MentionTextarea.vue'
import ModelPicker from './ModelPicker.vue'
import ProjectBadge from './ProjectBadge.vue'
import ChatProjectPicker from './ChatProjectPicker.vue'
import { t } from '@/i18n'
import { conversationTitle } from '@/lib/conversations'
import { usd } from '@/lib/format'
import { defaultEffortText, defaultModelText } from '@/lib/labels'
import { projectStyle } from '@/lib/project-color'
import { useChatStore } from '@/stores/chat'
import { useHarnessesStore } from '@/stores/harnesses'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'
import { useTicketsStore } from '@/stores/tickets'

const props = withDefaults(
  defineProps<{
    projectId: string
    /** `panel`: side panel next to the page; `page`: the chat page (and mobile). */
    variant?: 'panel' | 'page'
    /** Mobile chat page: a button goes back to the list of conversations. */
    showBack?: boolean
    /** Chat page of every project: a new conversation picks its project (`update:projectId`). */
    pickProject?: boolean
  }>(),
  { variant: 'panel', showBack: false, pickProject: false },
)
const emit = defineEmits<{ close: []; back: []; 'update:projectId': [projectId: string] }>()

const route = useRoute()
const router = useRouter()
const chat = useChatStore()
const harnesses = useHarnessesStore()
const projects = useProjectsStore()
const tickets = useTicketsStore()
const settings = useSettingsStore()

const scroller = useTemplateRef<HTMLElement>('scroller')
const input = useTemplateRef<InstanceType<typeof MentionTextarea>>('input')
const titleInput = useTemplateRef<HTMLInputElement>('titleInput')

const project = computed(() => projects.byId(props.projectId))
const projectTint = computed(() => projectStyle(projects.hue(props.projectId)))
/** "New conversation": nothing is created until the first message. */
const drafting = ref(false)
const conversation = computed(() => (drafting.value ? undefined : chat.current(props.projectId)))
const events = computed(() => (conversation.value && chat.events[conversation.value.id]) || [])
const list = computed(() => chat.forProject(props.projectId))

/** Title of the conversation being renamed in the page header. */
const editingTitle = ref(false)
const titleDraft = ref('')

const text = ref('')
const error = ref<string>()
const sending = ref(false)
const agent = ref<HarnessId>()
const defaultAgent = computed(() => project.value?.defaultAgents.spec ?? harnesses.ready[0])
const agentChoices = computed(() => harnesses.ready)

/** Model of the conversation being drafted; empty: the default the server resolves. */
const draftModel = ref('')
const currentAgent = computed(() => conversation.value?.agent ?? agent.value ?? defaultAgent.value)
const modelValue = computed(() =>
  conversation.value ? (conversation.value.model ?? '') : draftModel.value,
)
/** Same rule as the server: the project's spec model for this harness, then the application's. */
const defaultModelLabel = computed(() => {
  const harness = currentAgent.value
  if (conversation.value || !harness) return t('chat.harnessDefault')
  const forSpec = project.value?.defaultAgents.spec === harness ? project.value.models.spec : ''
  return defaultModelText(t('common.default'), forSpec || settings.globalModel(harness), (value) =>
    settings.modelLabel(harness, value),
  )
})

/** Effort of the conversation being drafted; empty: the default the server resolves. */
const draftEffort = ref<Effort>('')
const effortValue = computed<Effort>(() =>
  conversation.value ? ((conversation.value.effort ?? '') as Effort) : draftEffort.value,
)
/** Same rule as the server: the project's spec effort for this harness, then the application's. */
const defaultEffortLabel = computed(() => {
  const harness = currentAgent.value
  if (conversation.value || !harness) return t('chat.modelDefault')
  const forSpec = project.value?.defaultAgents.spec === harness ? project.value.efforts.spec : ''
  return defaultEffortText(
    t('common.default'),
    effortFor(harness, forSpec) || effortFor(harness, settings.settings?.harnessEfforts[harness]),
  )
})

function chooseAgent(value: HarnessId) {
  agent.value = value
  draftModel.value = ''
  draftEffort.value = ''
}

/** Like the model: kept for the creation, then applied to the next messages. */
async function chooseEffort(value: Effort) {
  const target = conversation.value
  if (!target) {
    draftEffort.value = value
    return
  }
  if (value === (target.effort ?? '')) return
  error.value = undefined
  try {
    await chat.setEffort(target.id, value)
  } catch (e) {
    error.value = (e as Error).message
  }
}

/** Before the first message, kept for the creation; afterwards, applied to the next messages. */
async function chooseModel(value: string) {
  const model = value.trim()
  const target = conversation.value
  if (!target) {
    draftModel.value = model
    return
  }
  if (model === (target.model ?? '')) return
  error.value = undefined
  try {
    await chat.setModel(target.id, model)
  } catch (e) {
    error.value = (e as Error).message
  }
}

const busy = computed(() => conversation.value?.status === 'running')
const waiting = computed(() => conversation.value?.status === 'waiting_input')

// ── Loading ──

/** The project changes for the conversation being drafted: it stays a draft. */
let keepDraft = false

watch(
  () => props.projectId,
  async (projectId) => {
    if (keepDraft) keepDraft = false
    else drafting.value = false
    error.value = undefined
    try {
      await Promise.all([
        chat.ensure(projectId),
        harnesses.ensure(),
        settings.ensure(),
        settings.loadModels(),
      ])
      if (!tickets.byProject[projectId]) await tickets.load(projectId)
    } catch (e) {
      error.value = (e as Error).message
    }
  },
  { immediate: true },
)

watch(
  () => conversation.value?.id,
  async (id) => {
    editingTitle.value = false
    if (!id || chat.events[id]) return
    try {
      await chat.loadEvents(id)
    } catch (e) {
      error.value = (e as Error).message
    }
  },
  { immediate: true },
)

// ── Ticket attached to the next message: the open ticket, or the one asked for ──

const contextTicketId = ref<number>()
const contextTicket = computed(() =>
  contextTicketId.value === undefined
    ? undefined
    : tickets.find(props.projectId, contextTicketId.value),
)

watch(
  () =>
    [
      route.name,
      route.params.projectId ?? route.query.project,
      route.params.ticketId,
      route.query.ticket,
    ] as const,
  ([name, projectId, ticketId, query]) => {
    if (projectId !== props.projectId) return
    const id = name === 'ticket' ? Number(ticketId) : Number(query)
    contextTicketId.value = Number.isInteger(id) && id > 0 ? id : undefined
  },
  { immediate: true },
)

watch(
  () => chat.requestedTicket,
  (requested) => {
    if (!requested || requested.projectId !== props.projectId) return
    contextTicketId.value = requested.ticketId
    chat.requestedTicket = undefined
    void nextTick(() => input.value?.focus())
  },
  { immediate: true },
)

// ── Scrolling: follows the thread while the reader is at its end ──

const atEnd = ref(true)

function onScroll() {
  const el = scroller.value
  if (el) atEnd.value = el.scrollHeight - el.scrollTop - el.clientHeight < 80
}

function scrollToEnd() {
  void nextTick(() => {
    const el = scroller.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

watch(
  () => [events.value.length, conversation.value?.status],
  () => atEnd.value && scrollToEnd(),
)
watch(
  () => conversation.value?.id,
  () => {
    atEnd.value = true
    scrollToEnd()
  },
)

onMounted(() => {
  scrollToEnd()
  if (props.variant === 'panel') input.value?.focus()
})

// ── Empty state ──

const starters = computed<{ icon: IconName; label: string; desc: string; text: string }[]>(() => [
  ...(contextTicket.value
    ? [
        {
          icon: 'pencil' as const,
          label: t('chat.starters.refineLabel', { id: contextTicket.value.id }),
          desc: t('chat.starters.refineDesc'),
          text: t('chat.starters.refineText'),
        },
      ]
    : []),
  {
    icon: 'board',
    label: t('chat.starters.splitLabel'),
    desc: t('chat.starters.splitDesc'),
    text: t('chat.starters.splitText'),
  },
  {
    icon: 'question',
    label: t('chat.starters.backlogLabel'),
    desc: t('chat.starters.backlogDesc'),
    text: t('chat.starters.backlogText'),
  },
  {
    icon: 'search',
    label: t('chat.starters.exploreLabel'),
    desc: t('chat.starters.exploreDesc'),
    text: t('chat.starters.exploreText'),
  },
])

/** Conversations to pick up again: those waiting for an answer first. */
const resume = computed(() =>
  [...list.value]
    .sort((a, b) => Number(b.status !== 'idle') - Number(a.status !== 'idle'))
    .slice(0, 3),
)

function useStarter(starter: string) {
  text.value = starter
  // Cursor at the end of the first line, where the idea goes.
  const at = starter.indexOf(' \n')
  void nextTick(() => input.value?.focus(at === -1 ? undefined : at + 1))
}

// ── Header ──

const linkedNames = computed(() =>
  (conversation.value?.linkedProjectIds ?? []).map((id) => projects.byId(id)?.name ?? id),
)

const pageMeta = computed(() => {
  const c = conversation.value
  if (!c) return ''
  const parts = [AGENT_LABELS[c.agent]]
  if (c.ticketCount) parts.push(t('common.tickets', c.ticketCount))
  if (c.costUsd !== undefined) parts.push(usd(c.costUsd))
  return parts.join(' · ')
})

function startRename() {
  if (!conversation.value) return
  titleDraft.value = conversationTitle(conversation.value)
  editingTitle.value = true
  void nextTick(() => {
    titleInput.value?.focus()
    titleInput.value?.select()
  })
}

async function saveTitle() {
  if (!editingTitle.value) return
  editingTitle.value = false
  const target = conversation.value
  const title = titleDraft.value.trim()
  if (!target || !title || title === conversationTitle(target)) return
  try {
    await chat.rename(target.id, title)
  } catch (e) {
    error.value = (e as Error).message
  }
}

// ── Actions ──

async function send() {
  const message = text.value.trim()
  if (!message || sending.value || busy.value || waiting.value) return
  sending.value = true
  error.value = undefined
  try {
    let target = conversation.value
    if (!target) {
      target = await chat.create(
        props.projectId,
        agent.value ?? defaultAgent.value,
        draftModel.value,
        draftEffort.value,
      )
      draftModel.value = ''
      draftEffort.value = ''
      drafting.value = false
    }
    // `#12` and `@projet` typed in the message, when they exist.
    const mentions = parseMentions(message)
    const known = new Set(tickets.list(props.projectId).map((t) => t.id))
    const ticketIds = [
      ...new Set([
        ...(contextTicket.value ? [contextTicket.value.id] : []),
        ...mentions.ticketIds.filter((id) => known.has(id)),
      ]),
    ]
    const projectIds = mentions.projectIds.filter(
      (id) => id !== props.projectId && projects.byId(id),
    )
    await chat.send(target.id, message, ticketIds, projectIds)
    text.value = ''
    // The agent knows the ticket now: not attached to every message.
    contextTicketId.value = undefined
    atEnd.value = true
    scrollToEnd()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    sending.value = false
  }
}

function onEscape(event: KeyboardEvent) {
  // Escape in a dialog only closes the dialog.
  if (props.variant === 'panel' && !(event.target as HTMLElement).closest('dialog')) emit('close')
}

async function stop() {
  if (!conversation.value) return
  try {
    await chat.cancel(conversation.value.id)
  } catch (e) {
    error.value = (e as Error).message
  }
}

function newConversation() {
  drafting.value = true
  draftModel.value = ''
  draftEffort.value = ''
  error.value = undefined
  void nextTick(() => input.value?.focus())
}

/** Shows a conversation, of this project or (chat page of every project) of another one. */
function selectConversation(id: string) {
  drafting.value = false
  error.value = undefined
  chat.select(chat.conversations[id]?.projectId ?? props.projectId, id)
}

/** Project of the conversation being drafted, on the chat page of every project. */
function chooseProject(projectId: string) {
  if (projectId === props.projectId) return
  keepDraft = true
  agent.value = undefined
  draftModel.value = ''
  draftEffort.value = ''
  contextTicketId.value = undefined
  emit('update:projectId', projectId)
}

function openPage() {
  const id = conversation.value?.id
  if (id) chat.select(props.projectId, id)
  emit('close')
  void router.push({
    name: 'chat',
    query: {
      project: props.projectId,
      ...(contextTicketId.value && { ticket: contextTicketId.value }),
    },
  })
}

const placeholder = computed(() => {
  if (waiting.value) return t('chat.placeholderWaiting')
  if (busy.value) return t('chatThread.thinking')
  if (conversation.value) return t('chat.placeholderReply')
  return t('chat.placeholder')
})

defineExpose({ newConversation, selectConversation, startRename, conversation })
</script>

<template>
  <section class="chat" :class="variant" :aria-label="$t('nav.chatTitle')" @keydown.esc="onEscape">
    <!-- Side panel: the title opens the list of conversations. -->
    <header v-if="variant === 'panel'" class="chat-header">
      <ConversationSwitcher
        :project-id="projectId"
        :conversation="conversation"
        @select="selectConversation"
        @open-page="openPage"
      />
      <button
        type="button"
        class="btn btn-ghost icon"
        :title="$t('chat.new')"
        :aria-label="$t('chat.new')"
        @click="newConversation"
      >
        <AppIcon name="plus" :size="18" :stroke-width="2" />
      </button>
      <button
        type="button"
        class="btn btn-ghost icon"
        :title="$t('chat.openPage')"
        :aria-label="$t('chat.openPage')"
        @click="openPage"
      >
        <AppIcon name="external" :size="18" />
      </button>
      <button
        type="button"
        class="btn btn-ghost icon"
        :title="`${$t('common.close')} ( c )`"
        :aria-label="$t('chat.close')"
        @click="emit('close')"
      >
        <AppIcon name="close" :size="18" :stroke-width="2" />
      </button>
    </header>

    <!-- Chat page: the title, renamed in place, and the conversation's menu. -->
    <header v-else class="chat-header page-head">
      <button
        v-if="showBack"
        type="button"
        class="btn btn-ghost icon"
        :aria-label="$t('chat.back')"
        @click="emit('back')"
      >
        <AppIcon name="chevron-left" :size="20" :stroke-width="2" />
      </button>
      <div class="heading">
        <div class="title-line">
          <template v-if="editingTitle">
            <label for="chat-title" class="visually-hidden">{{
              $t('chat.actions.titleLabel')
            }}</label>
            <input
              id="chat-title"
              ref="titleInput"
              v-model="titleDraft"
              class="input title-input"
              maxlength="120"
              :title="$t('chat.actions.renameHint')"
              @keydown.enter.prevent="saveTitle"
              @keydown.esc.stop="editingTitle = false"
              @blur="saveTitle"
            />
          </template>
          <template v-else>
            <h1>{{ conversation ? conversationTitle(conversation) : $t('chat.new') }}</h1>
            <button
              v-if="conversation"
              type="button"
              class="rename"
              :aria-label="$t('chat.actions.rename')"
              :title="$t('chat.actions.rename')"
              @click="startRename"
            >
              <AppIcon name="pencil" :size="15" />
            </button>
          </template>
        </div>
        <div class="meta-line">
          <span class="chip chip-mono project-chip project-tint" :style="projectTint">
            <ProjectBadge :project-id="projectId" :size="16" />{{ project?.name ?? projectId }}
          </span>
          <span v-for="name in linkedNames" :key="name" class="chip chip-mono chip-info"
            >+ {{ name }}</span
          >
          <span v-if="pageMeta" class="meta">{{ pageMeta }}</span>
        </div>
      </div>
      <RouterLink
        v-if="!showBack"
        :to="{ name: 'board', params: { projectId } }"
        class="btn btn-ghost btn-md board-link"
      >
        <AppIcon name="board" :size="16" />
        {{ $t('chat.onBoard') }}
      </RouterLink>
      <ConversationActions v-if="conversation" :conversation="conversation" @rename="startRename" />
    </header>

    <div ref="scroller" class="scroller" @scroll="onScroll">
      <div class="content">
        <ChatThread
          v-if="conversation && events.length"
          :conversation="conversation"
          :events="events"
        />
        <div v-else class="empty-state">
          <span class="empty-icon" aria-hidden="true"><AppIcon name="chat" :size="20" /></span>
          <h2>{{ $t('chat.emptyTitle') }}</h2>
          <p>{{ $t('chat.emptyBody') }}</p>
          <div class="starters">
            <button
              v-for="starter in starters"
              :key="starter.label"
              type="button"
              class="starter"
              @click="useStarter(starter.text)"
            >
              <AppIcon :name="starter.icon" :size="18" />
              <span class="starter-label">{{ starter.label }}</span>
              <span class="starter-desc">{{ starter.desc }}</span>
            </button>
          </div>
          <div v-if="!conversation && resume.length" class="resume">
            <div class="resume-head">
              <span>{{ $t('chat.resume') }}</span>
              <button v-if="variant === 'panel'" type="button" class="link-btn" @click="openPage">
                {{ $t('chat.seeAll') }}
              </button>
            </div>
            <button
              v-for="c in resume"
              :key="c.id"
              type="button"
              class="resume-row"
              @click="selectConversation(c.id)"
            >
              <ConversationRow :conversation="c" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <form class="composer" @submit.prevent="send">
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      <div class="composer-card" :class="{ disabled: waiting }">
        <div v-if="contextTicket" class="attachments">
          <span class="attachment" :title="$t('chat.attachedHint')">
            <AppIcon name="file" :size="14" />
            <span class="mono attachment-id">#{{ contextTicket.id }}</span>
            <span class="attachment-title">{{ contextTicket.title }}</span>
            <button
              type="button"
              class="attachment-remove"
              :aria-label="$t('chat.detach', { id: contextTicket.id })"
              @click="contextTicketId = undefined"
            >
              <AppIcon name="close" :size="12" :stroke-width="2.5" />
            </button>
          </span>
        </div>
        <label :for="`chat-input-${variant}`" class="visually-hidden">{{
          $t('chat.message')
        }}</label>
        <MentionTextarea
          :id="`chat-input-${variant}`"
          ref="input"
          v-model="text"
          :project-id="projectId"
          :placeholder="placeholder"
          :disabled="waiting"
          @submit="send"
        />
        <div class="toolbar">
          <button
            type="button"
            class="attach"
            :aria-label="$t('chat.composer.attach')"
            :title="$t('chat.composer.attach')"
            :disabled="waiting"
            @click="input?.startMention('#')"
          >
            <AppIcon name="plus" :size="16" :stroke-width="2" />
          </button>
          <ChatProjectPicker
            v-if="pickProject && !conversation"
            :id="`chat-project-${variant}`"
            :project-id="projectId"
            @update:project-id="chooseProject"
          />
          <ModelPicker
            v-if="currentAgent"
            :id="`chat-model-${variant}`"
            :agent="currentAgent"
            :agents="agentChoices"
            :locked="!!conversation"
            :model="modelValue"
            :default-label="defaultModelLabel"
            :effort="effortValue"
            :default-effort-label="defaultEffortLabel"
            :disabled="busy || waiting"
            :disabled-reason="$t('chat.modelBusy')"
            @update:agent="chooseAgent"
            @update:model="chooseModel"
            @update:effort="chooseEffort"
          />
          <span class="spacer"></span>
          <span v-if="variant === 'page' && !showBack" class="keys" aria-hidden="true">
            <kbd>↵</kbd> {{ $t('chat.composer.sendKey') }} · <kbd>⇧↵</kbd>
            {{ $t('chat.composer.newlineKey') }}
          </span>
          <button
            v-if="busy"
            type="button"
            class="send stop"
            :title="$t('chat.stop')"
            :aria-label="$t('chat.stop')"
            @click="stop"
          >
            <AppIcon name="stop" :size="15" />
          </button>
          <button
            v-else
            type="submit"
            class="send"
            :title="$t('chat.sendTitle')"
            :aria-label="$t('chat.send')"
            :disabled="sending || waiting || !text.trim()"
          >
            <AppIcon name="arrow-up" :size="17" :stroke-width="2.2" />
          </button>
        </div>
      </div>
    </form>
  </section>
</template>

<style scoped>
.chat {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  background: var(--surface);
}
.chat-header {
  position: relative;
  z-index: 2;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 64px;
  padding: 8px 8px 8px 10px;
  border-bottom: 1px solid var(--border-soft);
}
.icon {
  flex: 0 0 auto;
  width: 40px;
  padding: 0;
}
.page-head {
  gap: 8px;
  padding: 10px 16px 10px 20px;
}
.page-head:has(.icon) {
  padding-left: 8px;
}
.heading {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.title-line {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
h1 {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 16px;
  font-weight: 600;
}
.rename {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--subtle);
}
.rename:hover {
  background: var(--surface-subtle);
  color: var(--text);
}
.title-input {
  flex: 1;
  height: 32px;
  border: 2px solid var(--accent);
  font-size: 15px;
  font-weight: 600;
}
.meta-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.meta {
  font-size: 12px;
  color: var(--subtle);
}
.project-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding-left: 4px;
  background: var(--project-soft);
  color: var(--project-text);
}
.board-link {
  flex: 0 0 auto;
}

.scroller {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
}
.content {
  padding: 20px 16px;
}
.page .content {
  max-width: 780px;
  margin: 0 auto;
  padding: 28px 24px 24px;
}

.empty-state {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 16px 4px;
}
.page .empty-state {
  padding-top: 48px;
}
.empty-icon {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background: var(--accent-soft);
  color: var(--accent-strong);
  display: flex;
  align-items: center;
  justify-content: center;
}
.empty-state h2 {
  margin: 8px 0 0;
  font-size: 20px;
  font-weight: 600;
}
.empty-state p {
  margin: 0;
  max-width: 560px;
  color: var(--muted);
}
.starters {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
  gap: 10px;
  margin-top: 14px;
}
.starter {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-height: 96px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
  color: var(--muted);
  text-align: left;
}
.starter:hover {
  border-color: var(--border-hover);
  background: var(--surface-subtle);
}
.starter-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}
.starter-desc {
  font-size: 12px;
  color: var(--muted);
}
.resume {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 18px;
}
.resume-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 2px 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--subtle);
}
.link-btn {
  padding: 4px;
  border: 0;
  background: transparent;
  color: var(--accent-strong);
  font-size: 12px;
}
.resume-row {
  display: flex;
  padding: 8px 10px;
  border: 0;
  border-radius: var(--radius);
  background: transparent;
  color: var(--text);
  text-align: left;
  font-size: 14px;
}
.resume-row:hover {
  background: var(--surface-subtle);
}

.composer {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 4px 12px 14px;
}
.page .composer {
  width: 100%;
  max-width: 780px;
  margin: 0 auto;
  padding: 4px 24px 20px;
}
.composer .error-text {
  margin: 0;
  font-size: 13px;
}
.composer-card {
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: 0 2px 10px var(--shadow);
}
.composer-card:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.composer-card.disabled {
  background: var(--surface-subtle);
}
.attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 10px 10px 0;
}
.attachment {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  height: 28px;
  padding: 0 4px 0 8px;
  border-radius: var(--radius);
  background: var(--chip);
  color: var(--muted);
  font-size: 12px;
}
.attachment-id {
  flex: 0 0 auto;
}
.attachment-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
}
.attachment-remove {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
}
.attachment-remove:hover {
  background: var(--surface);
  color: var(--text);
}
.toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 4px 8px 8px;
}
.attach {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--muted);
}
.attach:hover:not(:disabled) {
  background: var(--surface-subtle);
  color: var(--text);
}
.spacer {
  flex: 1;
}
.keys {
  flex: 0 0 auto;
  font-size: 12px;
  color: var(--subtle);
  white-space: nowrap;
}
.send {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--accent);
  color: var(--on-accent);
}
.send:hover:not(:disabled) {
  background: var(--accent-strong);
}
.send:disabled {
  background: var(--border);
  color: var(--muted);
  opacity: 1;
}
.send.stop {
  background: var(--text);
  color: var(--surface);
}

@media (max-width: 720px) {
  .keys,
  .board-link {
    display: none;
  }
}
</style>
