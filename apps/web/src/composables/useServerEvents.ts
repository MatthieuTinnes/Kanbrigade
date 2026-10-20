import { ServerEvent } from '@kanbrigade/shared'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useTicketsStore } from '@/stores/tickets'

/** Connexion WebSocket au flux d'événements, avec reconnexion automatique. */
export function useServerEvents() {
  const connected = ref(false)
  const tickets = useTicketsStore()
  let socket: WebSocket | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let closed = false

  function connect() {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    socket = new WebSocket(`${protocol}//${location.host}/ws`)
    socket.onopen = () => {
      connected.value = true
      // Resynchronise ce qui a pu être manqué pendant la coupure.
      void tickets.fetchAll()
    }
    socket.onmessage = (message) => {
      const event = ServerEvent.safeParse(JSON.parse(String(message.data)))
      if (event.success) tickets.applyEvent(event.data)
    }
    socket.onclose = () => {
      connected.value = false
      if (!closed) retry = setTimeout(connect, 2000)
    }
  }

  onMounted(connect)
  onBeforeUnmount(() => {
    closed = true
    clearTimeout(retry)
    socket?.close()
  })

  return { connected }
}
