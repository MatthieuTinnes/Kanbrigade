<script setup lang="ts">
import {
  PREVIEW_CLOSE_CODES,
  PreviewServerMessage,
  type PreviewClientMessage,
  type PreviewPage,
} from '@kanbrigade/shared'
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

/**
 * Screen of the server's browser for a ticket's preview: draws the JPEG images it sends, and
 * sends back the mouse, touch and keyboard input. `mobile`: phone emulation, touch events;
 * `phoneFrame`: the phone's size inside a larger screen (on a computer).
 */
const props = defineProps<{
  projectId: string
  ticketId: number
  /** The preview runs: the screen connects, and reconnects after a cut. */
  active: boolean
  mobile: boolean
}>()
const emit = defineEmits<{
  /** Connected: the server sends the whole log and console again. */
  open: []
  message: [message: PreviewServerMessage]
}>()

const PHONE = { width: 390, height: 844 }

const wrap = useTemplateRef<HTMLDivElement>('wrap')
const canvas = useTemplateRef<HTMLCanvasElement>('canvas')
const keyboard = useTemplateRef<HTMLTextAreaElement>('keyboard')
const state = ref<'connecting' | 'open' | 'closed'>('closed')
const takenOver = ref(false)
const hasFrame = ref(false)
const size = ref({ width: 0, height: 0 })
const page = ref<PreviewPage>()

let socket: WebSocket | undefined
let retry: ReturnType<typeof setTimeout> | undefined
let observer: ResizeObserver | undefined
let disposed = false

/** On a computer, the phone keeps its size; on a phone, the screen is the phone. */
const phoneFrame = computed(() => props.mobile && size.value.width > PHONE.width + 32)

/** Size of the browser's viewport, and of the canvas on the page, in CSS pixels. */
const layout = computed(() => {
  const { width, height } = size.value
  if (!phoneFrame.value) {
    const viewport = { width: Math.max(200, width), height: Math.max(200, height) }
    return { viewport, scale: 1 }
  }
  const scale = Math.min(1, (height - 16) / PHONE.height, (width - 16) / PHONE.width)
  return { viewport: PHONE, scale }
})

const canvasStyle = computed(() => ({
  width: `${layout.value.viewport.width * layout.value.scale}px`,
  height: `${layout.value.viewport.height * layout.value.scale}px`,
}))

function send(message: PreviewClientMessage) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
}

let viewportTimer: ReturnType<typeof setTimeout> | undefined
function sendViewport() {
  clearTimeout(viewportTimer)
  viewportTimer = setTimeout(() => {
    const { viewport, scale } = layout.value
    if (!size.value.width) return
    // Twice the pixels at most: each image weighs on the connection.
    const ratio = Math.min(2, Math.max(1, Math.round(devicePixelRatio * scale * 4) / 4))
    send({
      type: 'viewport',
      width: Math.round(viewport.width),
      height: Math.round(viewport.height),
      deviceScaleFactor: ratio,
      mobile: props.mobile,
    })
  }, 120)
}

watch([() => props.mobile, () => layout.value.viewport], sendViewport, { deep: true })

function connect() {
  if (disposed || socket) return
  clearTimeout(retry)
  takenOver.value = false
  state.value = 'connecting'
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const path = `/ws/previews/${encodeURIComponent(props.projectId)}/${props.ticketId}`
  const ws = new WebSocket(`${protocol}//${location.host}${path}`)
  socket = ws
  ws.onopen = () => {
    state.value = 'open'
    emit('open')
    sendViewport()
  }
  ws.onmessage = (event) => {
    if (typeof event.data !== 'string') return void draw(event.data as Blob)
    const message = PreviewServerMessage.safeParse(JSON.parse(event.data))
    if (!message.success) return
    if (message.data.type === 'page') page.value = message.data.page
    emit('message', message.data)
  }
  ws.onclose = (event) => {
    if (socket !== ws) return
    socket = undefined
    state.value = 'closed'
    takenOver.value = event.code === PREVIEW_CLOSE_CODES.takenOver
    // A cut (server restart, network): back as soon as possible.
    if (props.active && !takenOver.value && event.code !== PREVIEW_CLOSE_CODES.notFound) {
      retry = setTimeout(connect, 2000)
    }
  }
}

function disconnect() {
  clearTimeout(retry)
  const ws = socket
  socket = undefined
  ws?.close()
  state.value = 'closed'
}

watch(
  () => props.active,
  (active) => (active ? connect() : disconnect()),
)

/** Images are drawn in order; one still decoding makes the next ones wait. */
let drawing = Promise.resolve()
function draw(blob: Blob) {
  drawing = drawing.then(async () => {
    const bitmap = await createImageBitmap(blob).catch(() => undefined)
    const el = canvas.value
    if (!bitmap || !el) return
    if (el.width !== bitmap.width || el.height !== bitmap.height) {
      el.width = bitmap.width
      el.height = bitmap.height
    }
    el.getContext('2d')?.drawImage(bitmap, 0, 0)
    bitmap.close()
    hasFrame.value = true
  })
}

// ── Input ──

function modifiers(event: MouseEvent | KeyboardEvent | WheelEvent | PointerEvent): number {
  return (
    (event.altKey ? 1 : 0) |
    (event.ctrlKey ? 2 : 0) |
    (event.metaKey ? 4 : 0) |
    (event.shiftKey ? 8 : 0)
  )
}

/** Position in the browser's viewport, in CSS pixels. */
function point(event: { clientX: number; clientY: number }) {
  const rect = canvas.value!.getBoundingClientRect()
  const { width, height } = layout.value.viewport
  const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value))
  return {
    x: clamp(((event.clientX - rect.left) / rect.width) * width, width),
    y: clamp(((event.clientY - rect.top) / rect.height) * height, height),
  }
}

const BUTTONS = ['left', 'middle', 'right'] as const
let lastDown = { at: 0, x: 0, y: 0, count: 0 }
/** Touches on the screen, for the phone emulation. */
const touches = new Map<number, { x: number; y: number }>()
let pendingMove: PreviewClientMessage | undefined

/** One move per frame at most: the others would only queue up. */
function sendMove(message: PreviewClientMessage) {
  if (!pendingMove) {
    requestAnimationFrame(() => {
      if (pendingMove) send(pendingMove)
      pendingMove = undefined
    })
  }
  pendingMove = message
}

function touchPoints() {
  return [...touches].map(([id, p]) => ({ id, x: p.x, y: p.y }))
}

function onPointerDown(event: PointerEvent) {
  canvas.value?.setPointerCapture(event.pointerId)
  // With a mouse, the keyboard follows; on a phone, it opens with its button only.
  if (event.pointerType === 'mouse') keyboard.value?.focus({ preventScroll: true })
  const p = point(event)
  if (props.mobile) {
    touches.set(event.pointerId, p)
    send({ type: 'touch', action: 'start', points: touchPoints(), modifiers: modifiers(event) })
    return
  }
  const near = Math.abs(p.x - lastDown.x) < 5 && Math.abs(p.y - lastDown.y) < 5
  const count = near && event.timeStamp - lastDown.at < 400 ? Math.min(3, lastDown.count + 1) : 1
  lastDown = { at: event.timeStamp, ...p, count }
  send({
    type: 'mouse',
    action: 'down',
    ...p,
    button: BUTTONS[event.button] ?? 'left',
    buttons: event.buttons,
    clickCount: count,
    modifiers: modifiers(event),
  })
}

function onPointerMove(event: PointerEvent) {
  const p = point(event)
  if (props.mobile) {
    if (!touches.has(event.pointerId)) return
    touches.set(event.pointerId, p)
    sendMove({ type: 'touch', action: 'move', points: touchPoints(), modifiers: modifiers(event) })
    return
  }
  sendMove({
    type: 'mouse',
    action: 'move',
    ...p,
    button: 'none',
    buttons: event.buttons,
    clickCount: 0,
    modifiers: modifiers(event),
  })
}

function onPointerUp(event: PointerEvent, cancel = false) {
  const p = point(event)
  if (props.mobile) {
    if (!touches.delete(event.pointerId)) return
    pendingMove = undefined
    send({
      type: 'touch',
      action: cancel ? 'cancel' : 'end',
      points: touchPoints(),
      modifiers: modifiers(event),
    })
    return
  }
  send({
    type: 'mouse',
    action: 'up',
    ...p,
    button: BUTTONS[event.button] ?? 'left',
    buttons: event.buttons,
    clickCount: lastDown.count,
    modifiers: modifiers(event),
  })
}

function onWheel(event: WheelEvent) {
  // Lines and pages, as pixels.
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? layout.value.viewport.height : 1
  send({
    type: 'wheel',
    ...point(event),
    deltaX: event.deltaX * unit,
    deltaY: event.deltaY * unit,
    modifiers: modifiers(event),
  })
}

/**
 * The hidden field keeps one space: with nothing to erase, phone keyboards send no Backspace.
 * A computer's keys go through `keydown`; a phone's text through `input` and composition.
 */
const SENTINEL = ' '
let composing = false

function resetKeyboard() {
  const el = keyboard.value
  if (!el) return
  el.value = SENTINEL
  el.setSelectionRange(1, 1)
}

function pressKey(key: string, code: string, keyCode: number, text?: string) {
  send({ type: 'key', action: 'down', key, code, keyCode, text, modifiers: 0 })
  send({ type: 'key', action: 'up', key, code, keyCode, modifiers: 0 })
}

function onKeyDown(event: KeyboardEvent) {
  // Phone keyboards (229), input methods and dead keys write in the field: see `input`.
  if (event.isComposing || event.keyCode === 229 || event.key === 'Dead') return
  const shortcut = event.ctrlKey || event.metaKey
  // Pasting from this computer's clipboard: the `paste` event.
  if (shortcut && event.key.toLowerCase() === 'v') return
  event.preventDefault()
  const text =
    event.key.length === 1 && !shortcut ? event.key : event.key === 'Enter' ? '\r' : undefined
  send({
    type: 'key',
    action: 'down',
    key: event.key,
    code: event.code,
    keyCode: event.keyCode,
    text,
    modifiers: modifiers(event),
  })
}

function onKeyUp(event: KeyboardEvent) {
  if (event.keyCode === 229 || event.key === 'Dead') return
  event.preventDefault()
  send({
    type: 'key',
    action: 'up',
    key: event.key,
    code: event.code,
    keyCode: event.keyCode,
    modifiers: modifiers(event),
  })
}

function flushTyped() {
  const value = keyboard.value?.value ?? SENTINEL
  if (value.length < SENTINEL.length) pressKey('Backspace', 'Backspace', 8)
  else {
    const typed = value.slice(SENTINEL.length)
    for (const [i, line] of typed.split('\n').entries()) {
      if (i > 0) pressKey('Enter', 'Enter', 13, '\r')
      if (line) send({ type: 'text', text: line })
    }
  }
  resetKeyboard()
}

function onInput() {
  if (!composing) flushTyped()
}

function onCompositionEnd() {
  composing = false
  flushTyped()
}

function onPaste(event: ClipboardEvent) {
  event.preventDefault()
  const text = event.clipboardData?.getData('text/plain')
  if (text) send({ type: 'text', text })
}

onMounted(() => {
  resetKeyboard()
  observer = new ResizeObserver(([entry]) => {
    if (!entry) return
    size.value = { width: entry.contentRect.width, height: entry.contentRect.height }
  })
  observer.observe(wrap.value!)
  if (props.active) connect()
})

onBeforeUnmount(() => {
  disposed = true
  observer?.disconnect()
  disconnect()
})

defineExpose({
  navigate: (url: string) => send({ type: 'navigate', url }),
  reload: () => send({ type: 'reload' }),
  back: () => send({ type: 'back' }),
  forward: () => send({ type: 'forward' }),
  /** Opens the phone's keyboard: typing goes to the field focused in the page. */
  showKeyboard: () => keyboard.value?.focus({ preventScroll: true }),
  /** Takes the preview back from the tab that opened it last. */
  reconnect: connect,
  /** Connects again: the server opens the app in its browser again if it failed to. */
  retry: () => {
    disconnect()
    connect()
  },
  state,
  takenOver,
  page,
})
</script>

<template>
  <div ref="wrap" class="screen" :class="{ framed: phoneFrame }">
    <div class="device" :style="canvasStyle">
      <canvas
        ref="canvas"
        class="canvas"
        :class="{ blank: !hasFrame }"
        :aria-label="
          page?.title ? $t('browser.screenTitled', { title: page.title }) : $t('browser.screen')
        "
        role="img"
        @pointerdown.prevent="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp($event)"
        @pointercancel="onPointerUp($event, true)"
        @wheel.prevent="onWheel"
        @contextmenu.prevent
      ></canvas>
      <textarea
        ref="keyboard"
        class="keyboard"
        :aria-label="$t('browser.keyboard')"
        autocapitalize="off"
        autocomplete="off"
        autocorrect="off"
        spellcheck="false"
        @keydown="onKeyDown"
        @keyup="onKeyUp"
        @input="onInput"
        @compositionstart="composing = true"
        @compositionend="onCompositionEnd"
        @paste="onPaste"
      ></textarea>
      <div v-if="!hasFrame || state !== 'open'" class="overlay" role="status">
        <slot name="overlay" :state="state" :taken-over="takenOver" :has-frame="hasFrame" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.screen {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  align-items: stretch;
  justify-content: center;
  overflow: hidden;
  background: var(--surface-subtle);
}
.screen.framed {
  align-items: center;
}
.device {
  position: relative;
  flex: 0 0 auto;
  background: #fff;
}
.framed .device {
  border-radius: 18px;
  overflow: hidden;
  box-shadow:
    0 0 0 8px #16181d,
    0 12px 32px var(--shadow);
}
.canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  cursor: default;
  outline: none;
}
.canvas.blank {
  visibility: hidden;
}
.keyboard {
  position: absolute;
  top: 0;
  left: 0;
  width: 1px;
  height: 1px;
  padding: 0;
  border: 0;
  opacity: 0;
  resize: none;
  pointer-events: none;
  /* Below 16 px, iOS zooms into the field. */
  font-size: 16px;
}
.overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px;
  text-align: center;
  color: var(--subtle);
  background: color-mix(in srgb, var(--surface-subtle) 88%, transparent);
}
</style>
