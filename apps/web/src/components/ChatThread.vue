<script setup lang="ts">
import {
  HARNESSES,
  mentionSegments,
  type ChatEvent,
  type Conversation,
  type MentionSegment,
} from '@kanbrigade/shared'
import type { RouteLocationRaw } from 'vue-router'
import { computed } from 'vue'
import ChatTicketCard from './ChatTicketCard.vue'
import MarkdownView from './MarkdownView.vue'
import QuestionForm from './QuestionForm.vue'
import { clock } from '@/lib/format'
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
  | { kind: 'single'; id: number; event: ChatEvent }

/** Consecutive tool calls (reading the code or the tickets) fold into one block. */
const blocks = computed<Block[]>(() => {
  const result: Block[] = []
  for (const event of props.events) {
    const last = result.at(-1)
    if (event.kind === 'tool' || event.kind === 'mcp') {
      if (last?.kind === 'tools') last.events.push(event)
      else result.push({ kind: 'tools', id: event.id, events: [event] })
    } else {
      result.push({ kind: 'single', id: event.id, event })
    }
  }
  return result
})

function toolSummary(events: ChatEvent[]): string {
  const counts = new Map<string, number>()
  for (const e of events) counts.set(e.tool ?? '?', (counts.get(e.tool ?? '?') ?? 0) + 1)
  return [...counts].map(([tool, n]) => (n > 1 ? `${tool} × ${n}` : tool)).join(' · ')
}

const avatar = computed(() => HARNESSES[props.conversation.agent].avatar)

const asked = (event: ChatEvent) => ({
  id: String(event.id),
  question: event.text,
  options: event.question!.options,
  multiSelect: event.question!.multiSelect,
  createdAt: event.at,
})
</script>

<template>
  <div class="thread">
    <template v-for="block in blocks" :key="block.id">
      <details v-if="block.kind === 'tools'" class="tools">
        <summary>
          <span class="mono count">
            {{ $t('chatThread.reads', block.events.length) }}
          </span>
          <span class="names">{{ toolSummary(block.events) }}</span>
        </summary>
        <ul>
          <li v-for="event in block.events" :key="event.id">
            <span class="mono tool">{{ event.tool }}</span>
            <span class="mono text">{{ event.text }}</span>
          </li>
        </ul>
      </details>
      <div v-else-if="block.event.kind === 'text'" class="message">
        <span class="avatar" aria-hidden="true">{{ avatar }}</span>
        <MarkdownView :source="block.event.text" class="message-body" />
      </div>
      <div v-else-if="block.event.kind === 'user'" class="user">
        <span class="user-label">{{ $t('runThread.you') }} · {{ clock(block.event.at) }}</span>
        <p>
          <template v-for="(segment, index) in mentionSegments(block.event.text)" :key="index">
            <RouterLink v-if="mentionLink(segment)" :to="mentionLink(segment)!" class="mention">{{
              segment.text
            }}</RouterLink>
            <template v-else>{{ segment.text }}</template>
          </template>
        </p>
      </div>
      <ChatTicketCard
        v-else-if="block.event.kind === 'ticket' && block.event.ticket"
        :event="block.event"
        :project-id="conversation.projectId"
      />
      <template v-else-if="block.event.kind === 'question' && block.event.question">
        <QuestionForm
          v-if="
            block.event.question.answer === undefined && conversation.status === 'waiting_input'
          "
          :question="asked(block.event)"
          compact
          class="question"
          :send="(body) => chat.answer(conversation.id, block.event.id, body)"
        />
        <div v-else class="answered">
          <p class="answered-question">{{ block.event.text }}</p>
          <p v-if="block.event.question.answer !== undefined" class="answered-answer">
            {{ block.event.question.answer }}
          </p>
          <p v-else class="answered-answer muted">{{ $t('chatThread.noAnswer') }}</p>
        </div>
      </template>
      <p v-else-if="block.event.kind === 'error'" class="error" role="alert">
        {{ block.event.text }}
      </p>
      <p v-else class="status">{{ clock(block.event.at) }} · {{ block.event.text }}</p>
    </template>
    <p v-if="conversation.status === 'running'" class="thinking" role="status">
      <span class="avatar" aria-hidden="true">{{ avatar }}</span>
      <span class="dots" aria-hidden="true"><span></span><span></span><span></span></span>
      <span class="visually-hidden">{{ $t('chatThread.thinking') }}</span>
    </p>
  </div>
</template>

<style scoped>
.thread {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.message {
  display: flex;
  gap: 12px;
}
.avatar {
  flex: 0 0 auto;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: var(--rail-selected);
  color: var(--on-rail);
  font-size: 13px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
}
.message-body {
  padding-top: 5px;
  min-width: 0;
}
.tools {
  margin-left: 44px;
  border-radius: 8px;
  background: var(--surface-subtle);
}
.tools summary {
  min-height: 36px;
  padding: 0 12px;
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--muted);
  list-style: none;
  cursor: pointer;
}
.tools summary::-webkit-details-marker {
  display: none;
}
.count {
  color: var(--text);
}
.names {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tools ul {
  margin: 0;
  padding: 0 12px 10px;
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
  color: var(--accent-strong);
}
.text {
  color: var(--muted);
  overflow-wrap: anywhere;
}
.user {
  align-self: flex-end;
  max-width: min(560px, 85%);
  padding: 10px 14px;
  border-radius: 12px 12px 4px 12px;
  background: var(--accent-soft);
}
.user-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--accent-strong);
}
.mention {
  font-weight: 600;
  color: var(--accent-strong);
}
.user p {
  margin: 4px 0 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.question {
  margin-left: 44px;
}
.answered {
  margin-left: 44px;
  padding: 10px 14px;
  border-left: 3px solid var(--accent);
  font-size: 14px;
}
.answered p {
  margin: 0;
}
.answered-question {
  font-weight: 600;
}
.answered-answer {
  margin-top: 4px !important;
  white-space: pre-wrap;
  color: var(--text-secondary);
}
.muted {
  color: var(--subtle);
}
.status {
  margin: 0 0 0 44px;
  font-size: 12px;
  color: var(--subtle);
  overflow-wrap: anywhere;
}
.error {
  margin: 0 0 0 44px;
  padding: 10px 14px;
  border-radius: 8px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.thinking {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 12px;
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
