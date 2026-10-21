<script setup lang="ts">
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'

/** `runId` : la session tmux d'une exécution synchrone ; `path` : un autre terminal (connexion d'un harnais). */
const props = defineProps<{ runId?: string; path?: string }>()
const emit = defineEmits<{ size: [cols: number, rows: number]; closed: [] }>()

const container = useTemplateRef<HTMLDivElement>('container')
const state = ref<'connecting' | 'open' | 'closed'>('connecting')
let terminal: Terminal | undefined
let socket: WebSocket | undefined
let observer: ResizeObserver | undefined

function send(message: object) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
}

function fit(addon: FitAddon) {
  addon.fit()
  if (!terminal) return
  emit('size', terminal.cols, terminal.rows)
  send({ type: 'resize', cols: terminal.cols, rows: terminal.rows })
}

onMounted(() => {
  terminal = new Terminal({
    fontFamily: "'JetBrains Mono', ui-monospace, monospace",
    fontSize: 13,
    cursorBlink: true,
    theme: { background: '#16181d', foreground: '#e6e8eb' },
  })
  const fitAddon = new FitAddon()
  terminal.loadAddon(fitAddon)
  terminal.open(container.value!)

  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const path = props.path ?? `/ws/terminal/${props.runId}`
  socket = new WebSocket(`${protocol}//${location.host}${path}`)
  socket.onopen = () => {
    state.value = 'open'
    fit(fitAddon)
    terminal?.focus()
  }
  socket.onmessage = (message) => terminal?.write(String(message.data))
  socket.onclose = () => {
    state.value = 'closed'
    emit('closed')
  }
  terminal.onData((data) => send({ type: 'input', data }))

  observer = new ResizeObserver(() => fit(fitAddon))
  observer.observe(container.value!)
})

onBeforeUnmount(() => {
  observer?.disconnect()
  socket?.close()
  terminal?.dispose()
})
</script>

<template>
  <div class="terminal-wrap">
    <div ref="container" class="terminal" role="log" aria-label="Sortie du terminal"></div>
    <p v-if="state === 'closed'" class="closed">
      <slot name="closed"
        >Terminal détaché. La session tmux continue si l’agent n’a pas quitté.</slot
      >
    </p>
  </div>
</template>

<style scoped>
.terminal-wrap {
  position: relative;
  background: #16181d;
}
.terminal {
  height: 560px;
  padding: 12px;
}
.closed {
  margin: 0;
  padding: 8px 12px;
  color: var(--rail-icon);
  font-size: 13px;
  border-top: 1px solid var(--rail-border);
}
</style>
