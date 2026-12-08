import { AGENT_LABELS, type ChatEvent, type ColumnId, type Conversation } from '@kanbrigade/shared'
import { t } from '@/i18n'
import { clock } from './format'
import { columnTitle } from './labels'

/** Title of a conversation: before its first message names it, "New conversation". */
export function conversationTitle(conversation: Pick<Conversation, 'title'>): string {
  return conversation.title || t('chat.new')
}

/** Sections of the chat history: pinned first, then by date of the last activity. */
export type ConversationGroupId = 'pinned' | 'today' | 'yesterday' | 'week' | 'older'

export interface ConversationGroup {
  id: ConversationGroupId
  items: Conversation[]
}

const GROUP_ORDER: ConversationGroupId[] = ['pinned', 'today', 'yesterday', 'week', 'older']
const DAY = 24 * 60 * 60 * 1000

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()

export function conversationGroup(
  conversation: Pick<Conversation, 'pinned' | 'updatedAt'>,
  now = new Date(),
): ConversationGroupId {
  if (conversation.pinned) return 'pinned'
  const today = startOfDay(now)
  const at = Date.parse(conversation.updatedAt)
  if (at >= today) return 'today'
  if (at >= today - DAY) return 'yesterday'
  if (at >= today - 6 * DAY) return 'week'
  return 'older'
}

/** Non-empty sections of the history, most recent first in each. */
export function groupConversations(
  conversations: Conversation[],
  now = new Date(),
): ConversationGroup[] {
  const sorted = [...conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  return GROUP_ORDER.map((id) => ({
    id,
    items: sorted.filter((c) => conversationGroup(c, now) === id),
  })).filter((group) => group.items.length)
}

/** Second line of a conversation in the history: what it is doing, else what it produced. */
export function conversationMeta(conversation: Conversation): string {
  if (conversation.status === 'running') return t('chat.history.answering')
  if (conversation.status === 'waiting_input') return t('chat.history.waiting')
  const tickets = conversation.ticketCount
    ? t('common.tickets', conversation.ticketCount)
    : t('chat.history.noTicket')
  return `${tickets} · ${AGENT_LABELS[conversation.agent]}`
}

/** Color of a column's dot: the columns the chat agent writes to have their own. */
export function columnColor(id: ColumnId): string {
  switch (id) {
    case 'backlog':
      return 'var(--status-backlog)'
    case 'ready':
      return 'var(--status-ready)'
    case 'done':
      return 'var(--ok)'
    default:
      return 'var(--accent)'
  }
}

/** Case and accent insensitive text, to compare with what the user types. */
export const normalize = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** The conversation as Markdown: messages, ticket changes and answered questions. */
export function conversationMarkdown(
  conversation: Conversation,
  events: ChatEvent[],
  now = new Date(),
): string {
  const agent = AGENT_LABELS[conversation.agent]
  const parts = [`# ${conversationTitle(conversation)}`]
  for (const event of events) {
    const at = clock(event.at, now)
    if (event.kind === 'user') parts.push(`**${t('runThread.you')}** · ${at}\n\n${event.text}`)
    else if (event.kind === 'text') parts.push(`**${agent}** · ${at}\n\n${event.text}`)
    else if (event.kind === 'error') parts.push(`> ${event.text}`)
    else if (event.kind === 'ticket' && event.ticket && !event.ticket.undone) {
      const { ticket } = event
      const label = ticket.type === 'created' ? t('chatTicket.created') : t('chatTicket.updated')
      parts.push(
        `> ${label} — #${ticket.ticketId} ${ticket.after.title} (${columnTitle(ticket.after.status)})`,
      )
    } else if (event.kind === 'question' && event.question) {
      const answer = event.question.answer ?? t('chatThread.noAnswer')
      parts.push(`> ${event.text}\n>\n> → ${answer.replace(/\n/g, '\n> ')}`)
    }
  }
  return `${parts.join('\n\n')}\n`
}
