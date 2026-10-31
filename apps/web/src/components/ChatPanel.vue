<script setup lang="ts">
import { AGENT_LABELS, parseMentions, type HarnessId } from '@kanbrigade/shared'
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from './AppIcon.vue'
import ChatThread from './ChatThread.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import MentionTextarea from './MentionTextarea.vue'
import { usd } from '@/lib/format'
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
  }>(),
  { variant: 'panel' },
)
const emit = defineEmits<{ close: [] }>()

const route = useRoute()
const router = useRouter()
const chat = useChatStore()
const harnesses = useHarnessesStore()
const projects = useProjectsStore()
const tickets = useTicketsStore()

const scroller = useTemplateRef<HTMLElement>('scroller')
const input = useTemplateRef<InstanceType<typeof MentionTextarea>>('input')
const confirmDelete = useTemplateRef<InstanceType<typeof ConfirmDialog>>('confirmDelete')

const project = computed(() => projects.byId(props.projectId))
/** « Nouvelle discussion »: nothing is created until the first message. */
const drafting = ref(false)
const conversation = computed(() => (drafting.value ? undefined : chat.current(props.projectId)))
const events = computed(() => (conversation.value && chat.events[conversation.value.id]) || [])
const list = computed(() => chat.forProject(props.projectId))

const text = ref('')
const error = ref<string>()
const sending = ref(false)
const agent = ref<HarnessId>()
const defaultAgent = computed(() => project.value?.defaultAgents.spec ?? harnesses.ready[0])
const agentChoices = computed(() => harnesses.ready)

const settings = useSettingsStore()
/** Model of the conversation being drafted; empty: the default the server resolves. */
const draftModel = ref('')
const currentAgent = computed(() => conversation.value?.agent ?? agent.value ?? defaultAgent.value)
const modelValue = computed(() =>
  conversation.value ? (conversation.value.model ?? '') : draftModel.value,
)
/** Same rule as the server: the project's spec model for this harness, then the application's. */
const defaultModelLabel = computed(() => {
  const harness = currentAgent.value
  if (conversation.value || !harness) return 'Défaut du harnais'
  const forSpec = project.value?.defaultAgents.spec === harness ? project.value.models.spec : ''
  const resolved = forSpec || settings.globalModel(harness)
  return `Défaut · ${resolved ? settings.modelLabel(harness, resolved) : 'harnais'}`
})
/** Free entry when the harness could not list its models. */
const freeModel = computed(
  () => !!currentAgent.value && !!settings.models && !settings.hasModels(currentAgent.value),
)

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

watch(
  () => props.projectId,
  async (projectId) => {
    drafting.value = false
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
  () => [route.name, route.params.projectId, route.params.ticketId, route.query.ticket] as const,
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

// ── Actions ──

const starters = computed(() => [
  ...(contextTicket.value
    ? [
        {
          label: 'Préciser ce ticket',
          text: 'Relis ce ticket et aide-moi à le préciser : questions ouvertes, critères d’acceptation, pistes dans le code.',
        },
      ]
    : []),
  {
    label: 'Découper une fonctionnalité',
    text: 'J’aimerais ajouter : \nAide-moi à découper cette fonctionnalité en tickets.',
  },
  {
    label: 'Relire le backlog',
    text: 'Relis les tickets du Backlog : lesquels sont flous, en double ou trop gros ? Propose des améliorations.',
  },
  {
    label: 'Explorer une idée dans le code',
    text: 'J’ai une idée : \nRegarde dans le code comment elle pourrait s’intégrer, et ce qu’elle implique.',
  },
])

function useStarter(starter: string) {
  text.value = starter
  // Cursor after the first line's colon, where the idea goes.
  const at = starter.indexOf(': \n')
  void nextTick(() => input.value?.focus(at === -1 ? undefined : at + 2))
}

/** Other projects cited in the conversation, by name. */
const linkedNames = computed(() =>
  (conversation.value?.linkedProjectIds ?? []).map((id) => projects.byId(id)?.name ?? id),
)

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
      )
      draftModel.value = ''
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
  // Escape in the confirmation dialog only closes the dialog.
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
  error.value = undefined
  void nextTick(() => input.value?.focus())
}

function selectConversation(id: string) {
  drafting.value = false
  chat.select(props.projectId, id)
}

async function remove() {
  const id = conversation.value?.id
  if (!id) return
  await chat.remove(id)
}

function openPage() {
  const id = conversation.value?.id
  if (id) chat.select(props.projectId, id)
  emit('close')
  void router.push({
    name: 'chat',
    params: { projectId: props.projectId },
    query: contextTicketId.value ? { ticket: contextTicketId.value } : undefined,
  })
}

const placeholder = computed(() => {
  if (waiting.value) return 'Répondez à la question de l’agent ci-dessus'
  if (busy.value) return 'L’agent répond…'
  return 'Une idée, une fonctionnalité… # cite un ticket, @ un autre projet'
})
</script>

<template>
  <section
    class="chat"
    :class="variant"
    aria-label="Discussion avec l’agent"
    @keydown.esc="onEscape"
  >
    <header class="chat-header">
      <div class="heading">
        <label :for="`chat-select-${variant}`" class="visually-hidden">Discussion</label>
        <select
          v-if="list.length"
          :id="`chat-select-${variant}`"
          class="conversation-select"
          :value="conversation?.id ?? ''"
          @change="selectConversation(($event.target as HTMLSelectElement).value)"
        >
          <option v-if="!conversation" value="" disabled>Nouvelle discussion</option>
          <option v-for="c in list" :key="c.id" :value="c.id">{{ c.title }}</option>
        </select>
        <span v-else class="conversation-title">Nouvelle discussion</span>
        <span class="mono meta">
          {{ project?.name ?? projectId
          }}<template v-for="name in linkedNames" :key="name"> + {{ name }}</template>
          <template v-if="conversation">
            · {{ AGENT_LABELS[conversation.agent] }}
            <template v-if="conversation.costUsd !== undefined">
              · {{ usd(conversation.costUsd) }}</template
            >
          </template>
        </span>
      </div>
      <button
        type="button"
        class="btn btn-ghost icon"
        title="Nouvelle discussion"
        aria-label="Nouvelle discussion"
        @click="newConversation"
      >
        <AppIcon name="plus" :size="18" :stroke-width="2" />
      </button>
      <button
        v-if="conversation"
        type="button"
        class="btn btn-ghost icon"
        title="Supprimer la discussion"
        aria-label="Supprimer la discussion"
        @click="confirmDelete?.open()"
      >
        <AppIcon name="trash" :size="18" />
      </button>
      <template v-if="variant === 'panel'">
        <button
          type="button"
          class="btn btn-ghost icon"
          title="Ouvrir en pleine page"
          aria-label="Ouvrir en pleine page"
          @click="openPage"
        >
          <AppIcon name="external" :size="18" />
        </button>
        <button
          type="button"
          class="btn btn-ghost icon"
          title="Fermer ( c )"
          aria-label="Fermer la discussion"
          @click="emit('close')"
        >
          <AppIcon name="close" :size="18" :stroke-width="2" />
        </button>
      </template>
    </header>

    <div ref="scroller" class="scroller" @scroll="onScroll">
      <div class="content">
        <ChatThread
          v-if="conversation && events.length"
          :conversation="conversation"
          :events="events"
        />
        <div v-else class="empty">
          <AppIcon name="chat" :size="32" />
          <h2>Préparer la suite</h2>
          <p>
            L’agent lit le code du projet et le tableau. Il crée et modifie les tickets en Backlog
            et en Prêt ; chaque changement s’annule depuis la discussion.
          </p>
          <div class="starters">
            <button
              v-for="starter in starters"
              :key="starter.label"
              type="button"
              class="btn btn-sm"
              @click="useStarter(starter.text)"
            >
              {{ starter.label }}
            </button>
          </div>
          <div v-if="!conversation && agentChoices.length > 1" class="agent-choice">
            <label :for="`chat-agent-${variant}`">Agent</label>
            <select
              :id="`chat-agent-${variant}`"
              class="btn btn-sm"
              :value="agent ?? defaultAgent"
              @change="
                ((agent = ($event.target as HTMLSelectElement).value as HarnessId),
                (draftModel = ''))
              "
            >
              <option v-for="id in agentChoices" :key="id" :value="id">
                {{ AGENT_LABELS[id] }}
              </option>
            </select>
          </div>
        </div>
      </div>
    </div>

    <form class="composer" @submit.prevent="send">
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      <div v-if="contextTicket" class="attached">
        <span class="chip chip-info">
          <span class="mono">#{{ contextTicket.id }}</span>
          <span class="attached-title">{{ contextTicket.title }}</span>
          <button
            type="button"
            class="chip-remove"
            :aria-label="`Ne pas joindre le ticket #${contextTicket.id}`"
            @click="contextTicketId = undefined"
          >
            <AppIcon name="close" :size="12" :stroke-width="2.5" />
          </button>
        </span>
        <span class="attached-hint">joint au message</span>
      </div>
      <div class="field">
        <label :for="`chat-input-${variant}`" class="visually-hidden">Message à l’agent</label>
        <MentionTextarea
          :id="`chat-input-${variant}`"
          ref="input"
          v-model="text"
          :project-id="projectId"
          :placeholder="placeholder"
          :disabled="waiting"
          @submit="send"
        />
        <button
          v-if="busy"
          type="button"
          class="btn send"
          title="Arrêter la réponse"
          aria-label="Arrêter la réponse"
          @click="stop"
        >
          <AppIcon name="stop" :size="16" />
        </button>
        <button
          v-else
          type="submit"
          class="btn btn-primary send"
          title="Envoyer (Entrée)"
          aria-label="Envoyer"
          :disabled="sending || waiting || !text.trim()"
        >
          <AppIcon name="send" :size="16" :stroke-width="2" />
        </button>
      </div>
      <div class="composer-footer">
        <template v-if="currentAgent">
          <label :for="`chat-model-${variant}`" class="model-label">Modèle</label>
          <!-- Enter in this field must not send the message: it validates the model. -->
          <input
            v-if="freeModel"
            :id="`chat-model-${variant}`"
            class="model-input mono"
            :value="modelValue"
            :placeholder="defaultModelLabel"
            :disabled="busy || waiting"
            @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
            @change="chooseModel(($event.target as HTMLInputElement).value)"
          />
          <select
            v-else
            :id="`chat-model-${variant}`"
            class="model-select"
            :value="modelValue"
            :disabled="busy || waiting"
            :title="busy || waiting ? 'Changez de modèle une fois la réponse terminée' : undefined"
            @change="chooseModel(($event.target as HTMLSelectElement).value)"
          >
            <option value="">{{ defaultModelLabel }}</option>
            <option
              v-for="option in settings.modelOptions(currentAgent, modelValue)"
              :key="option.value"
              :value="option.value"
              :title="option.description"
            >
              {{ option.label }}
            </option>
          </select>
        </template>
        <p class="hint">Entrée pour envoyer, Maj + Entrée pour aller à la ligne.</p>
      </div>
    </form>

    <ConfirmDialog
      ref="confirmDelete"
      title="Supprimer la discussion ?"
      confirm-label="Supprimer la discussion"
      :action="remove"
    >
      <p>
        <strong>{{ conversation?.title }}</strong> sera effacée. Les tickets que l’agent a créés ou
        modifiés restent sur le tableau.
      </p>
    </ConfirmDialog>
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
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 60px;
  padding: 8px 8px 8px 16px;
  border-bottom: 1px solid var(--border);
}
.heading {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.conversation-select,
.conversation-title {
  max-width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 15px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.conversation-select {
  align-self: flex-start;
  cursor: pointer;
}
.meta {
  font-size: 11px;
  color: var(--subtle);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.icon {
  flex: 0 0 auto;
  width: 40px;
  padding: 0;
}

.scroller {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
}
.content {
  padding: 16px;
}
.page .content {
  max-width: 820px;
  margin: 0 auto;
  padding: 24px 16px;
}

.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 32px 8px;
  text-align: center;
  color: var(--muted);
}
.empty h2 {
  margin: 0;
  font-size: 17px;
  color: var(--text);
}
.empty p {
  margin: 0;
  max-width: 420px;
  font-size: 14px;
}
.starters {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 8px;
}
.agent-choice {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  font-size: 13px;
}

.composer {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 16px 12px;
  border-top: 1px solid var(--border);
}
.page .composer {
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
  border-top: 0;
}
.composer .error-text {
  margin: 0;
}
.attached {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.attached .chip {
  min-width: 0;
  max-width: 100%;
}
.attached-title {
  overflow: hidden;
  text-overflow: ellipsis;
}
.chip-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin: -4px -6px -4px 0;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: inherit;
}
.chip-remove:hover {
  background: var(--surface);
}
.attached-hint {
  flex: 0 0 auto;
  font-size: 12px;
  color: var(--subtle);
}
.field {
  position: relative;
}
.send {
  position: absolute;
  right: 8px;
  bottom: 8px;
  width: 40px;
  padding: 0;
}
.composer-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}
.model-label {
  font-size: 12px;
  color: var(--subtle);
}
.model-select,
.model-input {
  min-width: 0;
  max-width: 220px;
  height: 28px;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text);
  font-size: 12px;
}
.model-select:disabled,
.model-input:disabled {
  opacity: 0.6;
}
.hint {
  margin: 0 0 0 auto;
  font-size: 11px;
  color: var(--subtle);
}
</style>
