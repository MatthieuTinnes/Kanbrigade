import type { ServerEvent } from '@kanbrigade/shared'

export interface AudienceLookups {
  ownerOf(projectId: string): string | undefined
  projectOfRun(id: string): string | undefined
  projectOfConversation(id: string): string | undefined
}

/**
 * Project an event is about, or null for what is not a project's: the installed tools, which
 * every user sees, and the skill libraries (each user's, see `eventAudience`).
 * The switch is exhaustive: a new event type must say who receives it.
 */
function eventProject(event: ServerEvent, lookups: AudienceLookups): string | null | undefined {
  switch (event.type) {
    case 'project.updated':
      return event.project.id
    case 'project.deleted':
    case 'ticket.created':
    case 'ticket.updated':
    case 'ticket.deleted':
    case 'conversation.deleted':
    case 'pr.created':
    case 'pr.merged':
    case 'ci.failed':
    case 'apk.ready':
      return event.projectId
    case 'run.updated':
      return event.run.projectId
    case 'run.event':
      return lookups.projectOfRun(event.event.runId)
    case 'agent.question':
    case 'question.answered':
      return event.question.projectId
    case 'review.done':
      return event.review.projectId
    case 'conversation.updated':
      return event.conversation.projectId
    case 'conversation.event':
      return lookups.projectOfConversation(event.event.conversationId)
    case 'forge.updated':
      return event.status.projectId
    case 'automation.updated':
      return event.automation.projectId
    case 'automation.execution':
      return event.execution.projectId
    case 'automation.journal':
      return event.entry.projectId
    case 'automation.deleted':
    case 'automation.settings':
    case 'automation.status':
    case 'automation.notice':
      return event.projectId
    case 'devApk.updated':
      return event.apk.projectId
    case 'preview.updated':
      return event.preview.projectId
    case 'harness.updated':
    case 'forgeCli.updated':
    case 'devTool.updated':
    case 'skill.updated':
    case 'skill.deleted':
    case 'settings.updated':
      return null
    default: {
      const unhandled: never = event
      throw new Error(`no audience for ${(unhandled as ServerEvent).type}`)
    }
  }
}

/**
 * Who receives an event: the owner of its project (a user id), everyone (null), or nobody
 * (undefined: its project is gone).
 */
export function eventAudience(
  event: ServerEvent,
  lookups: AudienceLookups,
): string | null | undefined {
  // The skill library and the settings are each user's own.
  if (
    event.type === 'skill.updated' ||
    event.type === 'skill.deleted' ||
    event.type === 'settings.updated'
  ) {
    return event.userId
  }
  const projectId = eventProject(event, lookups)
  if (projectId === null) return null
  return projectId === undefined ? undefined : lookups.ownerOf(projectId)
}
