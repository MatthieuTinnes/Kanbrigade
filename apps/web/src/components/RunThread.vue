<script setup lang="ts">
import { HARNESSES, type AgentKind, type RunEvent } from '@kanbrigade/shared'
import { computed } from 'vue'
import MarkdownView from './MarkdownView.vue'
import { clock } from '@/lib/format'

const props = defineProps<{ events: RunEvent[]; agent: AgentKind }>()

type Block =
  | { kind: 'tools'; id: number; events: RunEvent[] }
  | { kind: 'single'; id: number; event: RunEvent }

/** Les appels d'outils consécutifs sont regroupés dans un bloc repliable. */
const blocks = computed<Block[]>(() => {
  const result: Block[] = []
  for (const event of props.events) {
    const last = result.at(-1)
    if (event.kind === 'tool') {
      if (last?.kind === 'tools') last.events.push(event)
      else result.push({ kind: 'tools', id: event.id, events: [event] })
    } else {
      result.push({ kind: 'single', id: event.id, event })
    }
  }
  return result
})

function toolSummary(events: RunEvent[]): string {
  const counts = new Map<string, number>()
  for (const e of events) counts.set(e.tool ?? '?', (counts.get(e.tool ?? '?') ?? 0) + 1)
  return [...counts].map(([tool, n]) => (n > 1 ? `${tool} × ${n}` : tool)).join(' · ')
}

const avatar = computed(() => HARNESSES[props.agent].avatar)
</script>

<template>
  <div class="thread">
    <template v-for="block in blocks" :key="block.id">
      <details v-if="block.kind === 'tools'" class="tools card">
        <summary>
          <span class="mono count">
            {{ block.events.length }} appel{{ block.events.length > 1 ? 's' : '' }} d’outils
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
      <div v-else-if="block.event.kind === 'mcp'" class="mcp mono">
        {{ block.event.tool }}<template v-if="block.event.text"> · {{ block.event.text }}</template>
      </div>
      <div v-else-if="block.event.kind === 'user'" class="user">
        <span class="user-label">Vous · {{ clock(block.event.at) }}</span>
        <p>{{ block.event.text }}</p>
      </div>
      <p v-else-if="block.event.kind === 'error'" class="error" role="alert">
        {{ block.event.text }}
      </p>
      <p v-else class="status">{{ clock(block.event.at) }} · {{ block.event.text }}</p>
    </template>
  </div>
</template>

<style scoped>
.thread {
  display: flex;
  flex-direction: column;
  gap: 14px;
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
  border-radius: 10px;
}
.tools summary {
  min-height: 44px;
  padding: 0 14px;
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
  color: var(--text);
}
.names {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tools ul {
  margin: 0;
  padding: 0 14px 12px;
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
.mcp {
  margin-left: 44px;
  align-self: flex-start;
  display: flex;
  align-items: center;
  min-height: 36px;
  padding: 6px 12px;
  border-radius: 8px;
  background: var(--ok-soft);
  color: var(--ok-text);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.user {
  margin-left: 44px;
  align-self: flex-start;
  max-width: 600px;
  padding: 10px 14px;
  border-radius: 10px;
  background: var(--accent-soft);
}
.user-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--accent-strong);
}
.user p {
  margin: 4px 0 0;
  white-space: pre-wrap;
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
</style>
