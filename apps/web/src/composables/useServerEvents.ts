import { ServerEvent } from '@kanbrigade/shared'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useAutomationsStore } from '@/stores/automations'
import { useChatStore } from '@/stores/chat'
import { useForgeStore } from '@/stores/forge'
import { useDevApksStore } from '@/stores/devApks'
import { useDevToolsStore } from '@/stores/devTools'
import { useForgeClisStore } from '@/stores/forgeClis'
import { useHarnessesStore } from '@/stores/harnesses'
import { usePreviewsStore } from '@/stores/previews'
import { useProjectsStore } from '@/stores/projects'
import { useQuestionsStore } from '@/stores/questions'
import { useRunsStore } from '@/stores/runs'
import { useSettingsStore } from '@/stores/settings'
import { useSkillsStore } from '@/stores/skills'
import { useTicketsStore } from '@/stores/tickets'

/** WebSocket connection to the event stream, with automatic reconnection. */
export function useServerEvents() {
  const connected = ref(false)
  const auth = useAuthStore()
  const projects = useProjectsStore()
  const tickets = useTicketsStore()
  const runs = useRunsStore()
  const questions = useQuestionsStore()
  const forge = useForgeStore()
  const devApks = useDevApksStore()
  const harnesses = useHarnessesStore()
  const forgeClis = useForgeClisStore()
  const devTools = useDevToolsStore()
  const previews = usePreviewsStore()
  const chat = useChatStore()
  const skills = useSkillsStore()
  const settings = useSettingsStore()
  const automations = useAutomationsStore()
  let socket: WebSocket | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let closed = false

  function dispatch(event: ServerEvent) {
    switch (event.type) {
      case 'project.updated':
        return projects.upsert(event.project)
      case 'project.deleted':
        automations.forget(event.projectId)
        return projects.remove(event.projectId)
      case 'ticket.created':
      case 'ticket.updated':
        return tickets.upsert(event.projectId, event.ticket)
      case 'ticket.deleted':
        forge.remove(event.projectId, event.ticketId)
        devApks.remove(event.projectId, event.ticketId)
        previews.remove(event.projectId, event.ticketId)
        return tickets.remove(event.projectId, event.ticketId)
      case 'run.updated':
        return runs.upsert(event.run)
      case 'run.event':
        return runs.addEvent(event.event)
      case 'agent.question':
        return questions.add(event.question)
      case 'question.answered':
        return questions.resolve(event.question)
      case 'review.done':
        return runs.addReview(event.review)
      case 'conversation.updated':
        return chat.upsert(event.conversation)
      case 'conversation.deleted':
        return chat.forget(event.conversationId)
      case 'conversation.event':
        return chat.addEvent(event.event)
      case 'forge.updated':
        return forge.upsert(event.status)
      case 'automation.updated':
        return automations.upsert(event.automation)
      case 'automation.deleted':
        return automations.remove(event.projectId, event.id)
      case 'automation.settings':
        automations.settings[event.projectId] = event.settings
        return
      case 'automation.status':
        automations.status[event.projectId] = event.status
        return
      case 'automation.execution':
        return automations.upsertExecution(event.execution)
      case 'automation.journal':
        return automations.upsertEntry(event.entry)
      case 'devApk.updated':
        return devApks.upsert(event.apk)
      case 'harness.updated':
        return harnesses.upsert(event.harness)
      case 'forgeCli.updated':
        return forgeClis.upsert(event.cli)
      case 'devTool.updated':
        return devTools.upsert(event.tool)
      case 'preview.updated':
        return previews.upsert(event.preview)
      case 'skill.updated':
        return skills.upsert(event.skill)
      case 'skill.deleted':
        return skills.remove(event.name)
      case 'settings.updated':
        // The event carries no settings (they hold secrets): read them again once loaded.
        if (settings.settings) void settings.load()
        return
    }
  }

  async function resync() {
    await Promise.all([
      projects.fetchAll(),
      questions.load(),
      runs.load(),
      forge.load(),
      devApks.load(),
      harnesses.load(),
      forgeClis.load(),
      devTools.load(),
      previews.load(),
      ...(skills.loaded ? [skills.load()] : []),
      ...(settings.settings ? [settings.load()] : []),
    ])
    await Promise.all([
      ...Object.keys(tickets.byProject).map((id) => tickets.load(id)),
      ...Object.keys(chat.loaded).map((id) => chat.load(id).catch(() => undefined)),
      ...Object.keys(automations.executions).map((id) =>
        (automations.rules[id] ? automations.load(id) : automations.loadExecutions(id)).catch(
          () => undefined,
        ),
      ),
      ...Object.keys(chat.events).map((id) => chat.loadEvents(id).catch(() => chat.forget(id))),
    ])
  }

  function connect() {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    socket = new WebSocket(`${protocol}//${location.host}/ws`)
    socket.onopen = () => {
      connected.value = true
      // Catch up on what may have been missed during the outage.
      void resync()
    }
    socket.onmessage = (message) => {
      const event = ServerEvent.safeParse(JSON.parse(String(message.data)))
      if (event.success) dispatch(event.data)
    }
    socket.onclose = () => {
      connected.value = false
      // Refused for want of a session: no point retrying, the login screen takes over.
      if (auth.multiUser) void auth.check()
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
