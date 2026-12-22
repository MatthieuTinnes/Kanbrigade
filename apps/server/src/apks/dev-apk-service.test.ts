import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { ServerEvent } from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../db/client.js'
import { EventBus } from '../events/event-bus.js'
import { DevApkService, findBuiltApk } from './dev-apk-service.js'

const log = { info() {}, error() {} } as unknown as FastifyBaseLogger
const ticket = { id: 7, title: 'Mode sombre' }
const start = new Date('2026-10-25T10:00:00Z')

let workdir: string
let apksDir: string
let bus: EventBus
let service: DevApkService
let events: ServerEvent[]

/** Worktree file, dated before or after the start of the agent. */
function file(path: string, content: string, after = true) {
  const full = join(workdir, path)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content)
  const time = new Date(start.getTime() + (after ? 60_000 : -60_000))
  utimesSync(full, time, time)
}

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-apk-'))
  workdir = join(dir, 'worktree')
  apksDir = join(dir, 'apks')
  mkdirSync(workdir)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: workdir })
  git('init', '-q', '-b', 'main')
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init')

  const db = openDatabase({
    dbFile: join(dir, 'kanbrigade.db'),
    migrationsDir: resolve(import.meta.dirname, '../../drizzle'),
  })
  db.$client.exec(
    `INSERT INTO projects (id, name, repo_url, forge, default_agents, status)
     VALUES ('carnet', 'carnet', '/srv/carnet', 'other', '{}', 'ready')`,
  )
  bus = new EventBus()
  events = []
  bus.subscribe((event) => events.push(event))
  service = new DevApkService(db, bus, apksDir, log)
})

describe('findBuiltApk', () => {
  it('prend l’APK debug construit pendant l’exécution, pas un ancien ni un non signé', async () => {
    file('app/build/outputs/apk/debug/ancien-debug.apk', 'ancien', false)
    file('app/build/outputs/apk/release/app-release-unsigned.apk', 'release')
    file('app/build/outputs/apk/debug/app-debug.apk', 'debug')
    file('app/build/intermediates/apk/debug/app-debug.apk', 'intermédiaire')
    file('docs/exemple.apk', 'hors de build/outputs')
    const found = await findBuiltApk(workdir, start)
    expect(found?.path).toBe(join(workdir, 'app/build/outputs/apk/debug/app-debug.apk'))
  })

  it('ne trouve rien si l’agent n’a rien construit', async () => {
    file('app/build/outputs/apk/debug/app-debug.apk', 'ancien', false)
    expect(await findBuiltApk(workdir, start)).toBeUndefined()
  })
})

describe('DevApkService', () => {
  it('sert l’APK sous un lien aléatoire, remplace le précédent et l’annonce', async () => {
    file('app/build/outputs/apk/debug/app-debug.apk', 'v1')
    const first = await service.publish('carnet', ticket, workdir, start)
    expect(first).toMatchObject({ projectId: 'carnet', ticketId: 7, fileName: 'app-debug.apk' })
    expect(first!.sha).toMatch(/^[0-9a-f]{40}$/)
    const token = first!.downloadPath.split('/')[3]!
    expect(readFileSync(service.file(token)!.path, 'utf8')).toBe('v1')
    expect(events.map((e) => e.type)).toEqual(['devApk.updated', 'apk.ready'])

    file('app/build/outputs/apk/debug/app-debug.apk', 'v2')
    const second = await service.publish('carnet', ticket, workdir, start)
    expect(second!.downloadPath).not.toBe(first!.downloadPath)
    expect(service.file(token)).toBeUndefined()
    expect(readdirSync(join(apksDir, 'carnet'))).toHaveLength(1)
    expect(service.list('carnet')).toEqual([second])
  })

  it('oublie l’APK d’un ticket supprimé', async () => {
    file('app/build/outputs/apk/debug/app-debug.apk', 'v1')
    const apk = await service.publish('carnet', ticket, workdir, start)
    const path = service.file(apk!.downloadPath.split('/')[3]!)!.path
    bus.publish({ type: 'ticket.deleted', projectId: 'carnet', ticketId: 7 })
    // The file goes in the background, after the row.
    await vi.waitFor(() => expect(existsSync(path)).toBe(false))
    expect(service.list()).toEqual([])
  })
})
