import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { BUILTIN_PROFILES } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, type Db } from '../db/client.js'
import { projects as projectsTable } from '../db/schema.js'
import { EventBus } from '../events/event-bus.js'
import type { SettingsService } from '../settings/settings-service.js'
import { ProjectService } from './project-service.js'
import type { Workspaces } from './workspaces.js'

const log = { info() {}, warn() {}, error() {} } as unknown as FastifyBaseLogger

let dir: string
let db: Db
let projects: ProjectService
/** Status of the project in each update published, read from the database by the listener. */
let published: string[]
/** What the clone and the worktree count wait for. */
let endClone: (branch: string) => void
let endCount: (count: number) => void

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kanbrigade-projects-'))
  db = openDatabase({
    dbFile: join(dir, 'kanbrigade.db'),
    migrationsDir: resolve(import.meta.dirname, '../../drizzle'),
  })
  const cloned = new Promise<string>((r) => (endClone = r))
  const counted = new Promise<number>((r) => (endCount = r))
  published = []
  const events = new EventBus()
  events.subscribe((event) => {
    if (event.type === 'project.updated') {
      published.push(db.select().from(projectsTable).get()!.status)
    }
  })
  projects = new ProjectService(
    db,
    events,
    {
      clone: () => cloned,
      worktreeCount: () => counted,
    } as unknown as Workspaces,
    join(dir, 'projects'),
    log,
    () => 'claude',
    { ensure: async () => undefined } as never,
    { forUser: () => ({ agentProfiles: [...BUILTIN_PROFILES] }) } as unknown as SettingsService,
  )
})

afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

/** Whether the promise is still pending once everything already due has run. */
async function pending(promise: Promise<unknown>): Promise<boolean> {
  const later = new Promise((r) => setTimeout(r, 20, 'pending'))
  return (await Promise.race([promise, later])) === 'pending'
}

describe('stop', () => {
  it('waits for the clone and the updates nobody waits for', async () => {
    projects.create({ repoUrl: 'https://github.com/moi/carnet' })
    const stopped = projects.stop()
    expect(await pending(stopped)).toBe(true)

    // The update published at the creation is over, the clone is not.
    endCount(0)
    expect(await pending(stopped)).toBe(true)
    expect(published).toEqual(['cloning'])

    endClone('main')
    await stopped
    expect(published).toEqual(['cloning', 'ready'])
  })

  it('does not wait when nothing is going on', async () => {
    expect(await pending(projects.stop())).toBe(false)
  })
})
