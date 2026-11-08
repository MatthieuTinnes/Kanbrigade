import { DEFAULT_WORKFLOW, type Project, type Ticket } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { describe, expect, it } from 'vitest'
import { TicketArchiver } from './ticket-archiver.js'

const log = { info() {}, error() {} } as unknown as FastifyBaseLogger
const NOW = Date.parse('2026-11-08T12:00:00Z')
const daysAgo = (days: number) => new Date(NOW - days * 24 * 60 * 60_000).toISOString()

function ticket(id: number, patch: Partial<Ticket>): Ticket {
  return { id, status: 'done', updatedAt: daysAgo(0), ...patch } as Ticket
}

function archiver(projects: Partial<Project>[], tickets: Ticket[]) {
  const archived: string[] = []
  const service = new TicketArchiver(
    {
      list: () =>
        projects.map((p) => ({ status: 'ready', workflow: DEFAULT_WORKFLOW, ...p }) as Project),
    },
    {
      list: async () => tickets,
      archive: async (projectId, id) => {
        archived.push(`${projectId}#${id}`)
        return tickets.find((t) => t.id === id)!
      },
    },
    log,
  )
  return { service, archived }
}

describe('TicketArchiver', () => {
  it('archives the tickets in Done for longer than the project allows', async () => {
    const { service, archived } = archiver(
      [{ id: 'p', archiveAfterDays: 7 }],
      [
        ticket(1, { doneAt: daysAgo(8) }),
        ticket(2, { doneAt: daysAgo(6), updatedAt: daysAgo(10) }),
        // Done before `doneAt` existed: its last update counts.
        ticket(3, { updatedAt: daysAgo(9) }),
        ticket(4, { doneAt: daysAgo(30), archivedAt: daysAgo(20) }),
        ticket(5, { status: 'review', updatedAt: daysAgo(30) }),
      ],
    )

    await service.sweep(NOW)

    expect(archived).toEqual(['p#1', 'p#3'])
  })

  it('leaves the projects that never archive, or not cloned yet', async () => {
    const { service, archived } = archiver(
      [
        { id: 'never', archiveAfterDays: 0 },
        { id: 'cloning', archiveAfterDays: 7, status: 'cloning' },
      ],
      [ticket(1, { doneAt: daysAgo(100) })],
    )

    await service.sweep(NOW)

    expect(archived).toEqual([])
  })
})
