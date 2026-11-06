import type { ChatEvent, Conversation } from '@kanbrigade/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { i18n } from '@/i18n'
import {
  conversationGroup,
  conversationMarkdown,
  conversationMeta,
  groupConversations,
  normalize,
} from './conversations'
import { dayLabel, shortDate } from './format'

afterEach(() => (i18n.global.locale.value = 'fr'))

// Local time: the groups follow the user's days.
const now = new Date(2026, 10, 5, 15, 0)
const at = (days: number, hour = 10) => new Date(2026, 10, 5 - days, hour).toISOString()

function conversation(patch: Partial<Conversation> = {}): Conversation {
  return {
    id: 'c1',
    projectId: 'kanbrigade',
    title: 'Import GitLab',
    agent: 'claude',
    status: 'idle',
    linkedProjectIds: [],
    pinned: false,
    ticketCount: 0,
    createdAt: at(0),
    updatedAt: at(0),
    ...patch,
  }
}

describe('conversationGroup', () => {
  it('puts pinned conversations first, then sorts by day of last activity', () => {
    expect(conversationGroup(conversation({ pinned: true, updatedAt: at(30) }), now)).toBe('pinned')
    expect(conversationGroup(conversation({ updatedAt: at(0, 0) }), now)).toBe('today')
    expect(conversationGroup(conversation({ updatedAt: at(1, 23) }), now)).toBe('yesterday')
    expect(conversationGroup(conversation({ updatedAt: at(6) }), now)).toBe('week')
    expect(conversationGroup(conversation({ updatedAt: at(7) }), now)).toBe('older')
  })

  it('leaves out empty groups and keeps the most recent first', () => {
    const groups = groupConversations(
      [
        conversation({ id: 'a', updatedAt: at(0, 9) }),
        conversation({ id: 'b', updatedAt: at(10) }),
        conversation({ id: 'c', updatedAt: at(0, 11) }),
      ],
      now,
    )
    expect(groups.map((g) => [g.id, g.items.map((c) => c.id)])).toEqual([
      ['today', ['c', 'a']],
      ['older', ['b']],
    ])
  })
})

describe('conversationMeta', () => {
  it('tells what the agent is doing, else the tickets and the agent', () => {
    expect(conversationMeta(conversation({ status: 'running' }))).toBe('Répond…')
    expect(conversationMeta(conversation({ status: 'waiting_input' }))).toBe('Question en attente')
    expect(conversationMeta(conversation({ ticketCount: 3 }))).toBe('3 tickets · Claude')
    i18n.global.locale.value = 'en'
    expect(conversationMeta(conversation())).toBe('No ticket · Claude')
  })
})

describe('shortDate', () => {
  it('shows the time today, then the day, then the date', () => {
    expect(shortDate(at(0, 9), now, 'fr')).toBe('09:00')
    expect(shortDate(at(1), now, 'fr')).toBe('hier')
    expect(shortDate(at(1), now, 'en')).toBe('yesterday')
    expect(shortDate(at(3), now, 'en')).toBe('Mon')
    expect(shortDate(at(20), now, 'en')).toBe('Oct 16')
  })
})

describe('dayLabel', () => {
  it('names today and yesterday, else the date', () => {
    expect(dayLabel(at(0), now, 'fr')).toBe('Aujourd’hui')
    expect(dayLabel(at(1), now, 'en')).toBe('Yesterday')
    expect(dayLabel(at(2), now, 'fr')).toBe('Mardi 3 novembre')
  })
})

describe('normalize', () => {
  it('ignores case and accents', () => {
    expect(normalize('Équipe GitLab')).toBe('equipe gitlab')
  })
})

describe('conversationMarkdown', () => {
  it('keeps the messages, the changes still standing and the answers', () => {
    const event = (patch: Partial<ChatEvent>): ChatEvent => ({
      id: 1,
      conversationId: 'c1',
      kind: 'text',
      text: '',
      at: at(0, 9),
      ...patch,
    })
    const ticket = (ticketId: number, undone: boolean) => ({
      type: 'created' as const,
      ticketId,
      after: { title: `Ticket ${ticketId}`, body: '', status: 'backlog' as const },
      undone,
    })
    const markdown = conversationMarkdown(
      conversation(),
      [
        event({ kind: 'user', text: 'Découpe l’import' }),
        event({ kind: 'tool', tool: 'Read', text: 'gitlab.ts' }),
        event({ kind: 'text', text: 'Voici deux tickets.' }),
        event({ kind: 'ticket', ticket: ticket(42, false) }),
        event({ kind: 'ticket', ticket: ticket(43, true) }),
        event({
          kind: 'question',
          text: 'Issues fermées ?',
          question: { options: [], multiSelect: false, answer: 'Non' },
        }),
      ],
      now,
    )
    expect(markdown).toBe(
      [
        '# Import GitLab',
        '**Vous** · 09:00\n\nDécoupe l’import',
        '**Claude** · 09:00\n\nVoici deux tickets.',
        '> Créé — #42 Ticket 42 (Backlog)',
        '> Issues fermées ?\n>\n> → Non',
      ].join('\n\n') + '\n',
    )
  })
})
