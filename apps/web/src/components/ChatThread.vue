<script setup lang="ts">
import {
  AGENT_LABELS,
  HARNESSES,
  mentionSegments,
  type ChatEvent,
  type Conversation,
  type MentionSegment,
} from '@kanbrigade/shared'
import type { RouteLocationRaw } from 'vue-router'
import { computed, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import ChatTicketGroup from './ChatTicketGroup.vue'
import MarkdownView from './MarkdownView.vue'
import QuestionForm from './QuestionForm.vue'
import { clock, dayLabel, duration } from '@/lib/format'
import { useChatStore } from '@/stores/chat'
import { useProjectsStore } from '@/stores/projects'

const props = defineProps<{ conversation: Conversation; events: ChatEvent[] }>()

const chat = useChatStore()
const projects = useProjectsStore()

/** Link of a `#12` or `@projet` in a message of the user; none for an unknown project. */
function mentionLink(segment: MentionSegment): RouteLocationRaw | undefined {
  if ('ticketId' in segment) {
    return {
      name: 'ticket',
      params: { projectId: props.conversation.projectId, ticketId: segment.ticketId },
    }
  }
  if ('projectId' in segment && projects.byId(segment.projectId)) {
    return { name: 'board', params: { projectId: segment.projectId } }
  }
  return undefined
}

type Block =
  | { kind: 'tools'; id: number; events: ChatEvent[] }
  | { kind: 'tickets'; id: number; events: ChatEvent[] }
  | { kind: 'single'; id: number; event: ChatEvent }

interface AgentTurn {
  kind: 'agent'
  id: number
  blocks: Block[]
  /** Time of the message the agent answers. */
  askedAt?: string
  first: ChatEvent
  last: ChatEvent
}

type Item =
  | { kind: 'day'; id: string; label: string }
  | { kind: 'user'; id: number; event: ChatEvent }
  | AgentTurn

const GROUPED = { tool: 'tools', mcp: 'tools', ticket: 'tickets', settings: 'tickets' } as const

/**
 * The thread as turns: each message of the user, then the agent's answer, where consecutive tool
 * calls fold into one line and consecutive changes (tickets, settings) into one card.
 */
const items = computed<Item[]>(() => {
  const result: Item[] = []
  let turn: AgentTurn | undefined
  let day = ''
  let askedAt: string | undefined
  for (const event of props.events) {
    if (event.kind === 'user') {
      const date = new Date(event.at).toDateString()
      if (date !== day) {
        day = date
        result.push({ kind: 'day', id: `day-${event.id}`, label: dayLabel(event.at) })
      }
      result.push({ kind: 'user', id: event.id, event })
      askedAt = event.at
      turn = undefined
      continue
    }
    if (!turn) {
      turn = { kind: 'agent', id: event.id, blocks: [], askedAt, first: event, last: event }
      result.push(turn)
    }
    turn.last = event
    const grouped = GROUPED[event.kind as keyof typeof GROUPED]
    const previous = turn.blocks.at(-1)
    if (grouped && previous?.kind === grouped) previous.events.push(event)
    else if (grouped) turn.blocks.push({ kind: grouped, id: event.id, events: [event] })
    else turn.blocks.push({ kind: 'single', id: event.id, event })
  }
  return result
})

const running = computed(() => props.conversation.status === 'running')
const lastItem = computed(() => items.value.at(-1))
/** The agent was asked and has not written anything yet. */
const pendingTurn = computed(() => running.value && lastItem.value?.kind !== 'agent')

function toolSummary(events: ChatEvent[]): string {
  const counts = new Map<string, number>()
  for (const e of events) counts.set(e.tool ?? '?', (counts.get(e.tool ?? '?') ?? 0) + 1)
  return [...counts].map(([tool, n]) => (n > 1 ? `${tool} × ${n}` : tool)).join(' · ')
}

const avatar = computed(() => HARNESSES[props.conversation.agent].avatar)
const agentName = computed(() => AGENT_LABELS[props.conversation.agent])

const asked = (event: ChatEvent) => ({
  id: String(event.id),
  question: event.text,
  options: event.question!.options,
  multiSelect: event.question!.multiSelect,
  createdAt: event.at,
})

const texts = (turn: AgentTurn) =>
  turn.blocks
    .filter((b): b is Extract<Block, { kind: 'single' }> => b.kind === 'single')
    .filter((b) => b.event.kind === 'text')
    .map((b) => b.event.text)

/** The turn is over: the agent is not answering it any more. */
const done = (turn: AgentTurn) => !running.value || turn !== lastItem.value

const copied = ref<number>()

async function copy(turn: AgentTurn) {
  await navigator.clipboard.writeText(texts(turn).join('\n\n'))
  copied.value = turn.id
  setTimeout(() => {
    if (copied.value === turn.id) copied.value = undefined
  }, 1500)
}
</script>

<template>
  <div class="thread">
    <template v-for="item in items" :key="item.id">
      <div v-if="item.kind === 'day'" class="day" role="separator">{{ item.label }}</div>

      <div v-else-if="item.kind === 'user'" class="user">
        <span class="user-label">{{ $t('runThread.you') }} · {{ clock(item.event.at) }}</span>
        <p class="bubble">
          <template v-for="(segment, index) in mentionSegments(item.event.text)" :key="index">
            <RouterLink v-if="mentionLink(segment)" :to="mentionLink(segment)!" class="mention">{{
              segment.text
            }}</RouterLink>
            <template v-else>{{ segment.text }}</template>
          </template>
        </p>
      </div>

      <div v-else class="turn">
        <span class="avatar" aria-hidden="true">{{ avatar }}</span>
        <div class="turn-body">
          <div class="turn-head">
            <strong>{{ agentName }}</strong>
            <span>{{ clock(item.first.at) }}</span>
          </div>

          <template v-for="block in item.blocks" :key="block.id">
            <details v-if="block.kind === 'tools'" class="tools">
              <summary>
                <AppIcon name="file" :size="16" />
                <span class="count">{{ $t('chatThread.readCount', block.events.length) }}</span>
                <span class="names mono">{{ toolSummary(block.events) }}</span>
                <AppIcon name="chevron-right" :size="16" :stroke-width="2" class="chevron" />
              </summary>
              <ul>
                <li v-for="event in block.events" :key="event.id">
                  <span class="mono tool">{{ event.tool }}</span>
                  <span class="mono text">{{ event.text }}</span>
                </li>
              </ul>
            </details>

            <ChatTicketGroup
              v-else-if="block.kind === 'tickets'"
              :events="block.events.filter((e) => e.ticket || e.settings)"
              :project-id="conversation.projectId"
            />

            <MarkdownView
              v-else-if="block.event.kind === 'text'"
              :source="block.event.text"
              class="message-body"
            />

            <template v-else-if="block.event.kind === 'question' && block.event.question">
              <QuestionForm
                v-if="
                  block.event.question.answer === undefined &&
                  conversation.status === 'waiting_input'
                "
                :question="asked(block.event)"
                compact
                :send="(body) => chat.answer(conversation.id, block.event.id, body)"
              />
              <div v-else class="answered">
                <span class="answered-label">{{
                  block.event.question.answer !== undefined
                    ? $t('chatThread.answered')
                    : $t('chatThread.unanswered')
                }}</span>
                <span class="answered-question">{{ block.event.text }}</span>
                <span v-if="block.event.question.answer !== undefined" class="answered-answer">
                  <AppIcon name="check" :size="16" :stroke-width="2.2" class="answered-check" />
                  {{ block.event.question.answer }}
                </span>
              </div>
            </template>

            <p v-else-if="block.event.kind === 'error'" class="error" role="alert">
              {{ block.event.text }}
            </p>
            <p v-else class="status">{{ block.event.text }}</p>
          </template>

          <p v-if="!done(item)" class="thinking" role="status">
            <span class="dots" aria-hidden="true"><span></span><span></span><span></span></span>
            <span class="visually-hidden">{{ $t('chatThread.thinking') }}</span>
          </p>
          <div v-else-if="texts(item).length" class="turn-foot">
            <button
              type="button"
              class="foot-btn"
              :aria-label="$t('chatThread.copyLabel')"
              @click="copy(item)"
            >
              <AppIcon :name="copied === item.id ? 'check' : 'copy'" :size="15" />
              {{ copied === item.id ? $t('chatThread.copied') : $t('chatThread.copy') }}
            </button>
            <span class="foot-meta">
              {{ clock(item.last.at) }}
              <template v-if="item.askedAt"> · {{ duration(item.askedAt, item.last.at) }}</template>
            </span>
          </div>
        </div>
      </div>
    </template>

    <div v-if="pendingTurn" class="turn">
      <span class="avatar" aria-hidden="true">{{ avatar }}</span>
      <div class="turn-body">
        <div class="turn-head">
          <strong>{{ agentName }}</strong>
        </div>
        <p class="thinking" role="status">
          <span class="dots" aria-hidden="true"><span></span><span></span><span></span></span>
          <span class="visually-hidden">{{ $t('chatThread.thinking') }}</span>
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.thread {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.day {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 12px;
  color: var(--subtle);
}
.day::before,
.day::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--border-soft);
}
.user {
  align-self: flex-end;
  max-width: min(560px, 88%);
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}
.user-label {
  font-size: 12px;
  color: var(--subtle);
}
.bubble {
  margin: 0;
  padding: 10px 14px;
  border-radius: 14px 14px 4px 14px;
  background: var(--accent-soft);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.mention {
  font-weight: 600;
  color: var(--accent-strong);
  text-decoration: none;
}
.mention:hover {
  text-decoration: underline;
}
.turn {
  display: flex;
  gap: 12px;
}
.avatar {
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  border-radius: var(--radius);
  background: var(--rail-selected);
  color: var(--on-rail);
  font-size: 12px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
}
.turn-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.turn-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding-top: 3px;
  font-size: 12px;
  color: var(--subtle);
}
.turn-head strong {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}
.message-body {
  min-width: 0;
}
.tools {
  border: 1px solid var(--border-soft);
  border-radius: 10px;
  background: var(--surface-subtle);
}
.tools summary {
  min-height: 40px;
  padding: 0 12px;
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
  color: var(--muted);
  list-style: none;
  cursor: pointer;
}
.tools summary::-webkit-details-marker {
  display: none;
}
.count {
  flex: 0 0 auto;
  font-weight: 500;
  color: var(--text);
}
.names {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}
.chevron {
  flex: 0 0 auto;
  transition: transform 0.15s;
}
.tools[open] .chevron {
  transform: rotate(90deg);
}
.tools ul {
  margin: 0;
  padding: 0 12px 12px 38px;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
}
.tools li {
  display: flex;
  gap: 10px;
  min-width: 0;
}
.tool {
  flex: 0 0 auto;
  min-width: 80px;
  color: var(--accent-strong);
}
.text {
  color: var(--muted);
  overflow-wrap: anywhere;
}
.answered {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border: 1px solid var(--border-soft);
  border-radius: var(--radius-lg);
  background: var(--surface-muted);
  font-size: 14px;
}
.answered-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
}
.answered-question {
  font-weight: 500;
}
.answered-answer {
  display: flex;
  gap: 8px;
  white-space: pre-wrap;
  color: var(--text-secondary);
}
.answered-check {
  flex: 0 0 auto;
  margin-top: 2px;
  color: var(--ok);
}
.status {
  margin: 0;
  font-size: 12px;
  color: var(--subtle);
  overflow-wrap: anywhere;
}
.error {
  margin: 0;
  padding: 10px 14px;
  border-radius: var(--radius);
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.turn-foot {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: -4px 0 0 -8px;
}
.foot-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 13px;
}
.foot-btn:hover {
  background: var(--surface-subtle);
  color: var(--text);
}
.foot-meta {
  font-size: 12px;
  color: var(--subtle);
}
.thinking {
  margin: 0;
  display: flex;
  align-items: center;
  min-height: 24px;
}
.dots {
  display: flex;
  gap: 4px;
}
.dots span {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--subtle);
  animation: blink 1.2s infinite ease-in-out;
}
.dots span:nth-child(2) {
  animation-delay: 0.2s;
}
.dots span:nth-child(3) {
  animation-delay: 0.4s;
}
@keyframes blink {
  0%,
  80%,
  100% {
    opacity: 0.25;
  }
  40% {
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .dots span {
    animation: none;
  }
}
</style>
