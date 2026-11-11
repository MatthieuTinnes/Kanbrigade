import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  DEFAULT_PROJECT_PREVIEW,
  DEFAULT_SETTINGS,
  DEFAULT_WORKFLOW,
  type CiCheck,
  type Project,
  type ProjectGitSettings,
  type ServerEvent,
  type Ticket,
} from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { zipSync } from 'fflate'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../db/client.js'
import { EventBus } from '../events/event-bus.js'
import type { ProjectService } from '../projects/project-service.js'
import { SERVER_ACCOUNT } from '../accounts/accounts.js'
import type { SettingsService } from '../settings/settings-service.js'
import type { TicketService } from '../tickets/ticket-service.js'
import type { ArtifactRef, ForgeClient, PullRequestInfo } from './forge-client.js'
import { ForgeService } from './forge-service.js'

vi.mock('./repositories.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./repositories.js')>()),
  createGithubRepository: async () => ({
    repoUrl: 'https://github.com/moi/potager.git',
    defaultBranch: 'main',
    webUrl: 'https://github.com/moi/potager',
  }),
}))

/** Fake forge: the state of the PR and of the CI is driven by the test. */
class FakeForge implements ForgeClient {
  pr: PullRequestInfo = {
    number: 7,
    url: 'https://github.com/moi/carnet/pull/7',
    state: 'open',
    draft: false,
    title: 'Recherche par ingrédient',
    headSha: 'aaa',
  }
  checks_: CiCheck[] = []
  artifacts_: ArtifactRef[] = []
  downloads: string[] = []

  async findPullRequest(branch: string) {
    return branch === 'ticket/41-recherche' ? this.pr : undefined
  }
  async getPullRequest() {
    return this.pr
  }
  async checks() {
    return this.checks_
  }
  async artifacts() {
    return this.artifacts_
  }
  async downloadArtifact(artifact: ArtifactRef) {
    this.downloads.push(artifact.name)
    return artifact.name === 'app-debug'
      ? zipSync({ 'apk/debug/app-debug.apk': new Uint8Array([42]) })
      : zipSync({ 'index.html': new Uint8Array([1]) })
  }
}

const project: Project = {
  id: 'carnet',
  name: 'carnet',
  repoUrl: 'git@github.com:moi/carnet.git',
  forge: 'github',
  defaultBranch: 'main',
  ticketStore: 'kanbrigade',
  workflow: DEFAULT_WORKFLOW,
  defaultAgents: { spec: 'claude', dev: 'claude', review: 'codex' },
  models: { spec: '', dev: '', review: '' },
  mise: false,
  git: { userName: '', userEmail: '', commitFormat: '', language: '' },
  agentPrompts: { spec: '', dev: '', review: '' },
  mcpServers: {},
  skills: {},
  android: false,
  preview: DEFAULT_PROJECT_PREVIEW,
  autoRun: false,
  archiveAfterDays: 7,
  status: 'ready',
  createdAt: '2026-10-20T10:00:00.000Z',
}

let forge: FakeForge
let service: ForgeService
let ticket: Ticket
let events: ServerEvent[]
let apksDir: string

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-forge-'))
  apksDir = join(dir, 'apks')
  const db = openDatabase({
    dbFile: join(dir, 'kanbrigade.db'),
    migrationsDir: resolve(import.meta.dirname, '../../drizzle'),
  })
  db.$client.exec(
    `INSERT INTO projects (id, name, repo_url, forge, default_agents, status)
     VALUES ('carnet', 'carnet', '${project.repoUrl}', 'github', '{}', 'ready')`,
  )
  ticket = {
    id: 41,
    slug: 'recherche',
    title: 'Recherche par ingrédient',
    status: 'review',
    position: 1,
    branch: 'ticket/41-recherche',
    body: '',
    attachments: [],
    createdAt: project.createdAt,
    updatedAt: project.createdAt,
  }
  const bus = new EventBus()
  events = []
  bus.subscribe((event) => events.push(event))
  const tickets = {
    list: async () => [ticket],
    get: async () => ticket,
    update: async (_p: string, _id: number, patch: Partial<Ticket>) => {
      ticket = { ...ticket, ...patch }
      return ticket
    },
  }
  forge = new FakeForge()
  service = new ForgeService(
    db,
    bus,
    {
      list: () => [project],
      get: () => project,
      ownerOf: () => 'default',
    } as unknown as ProjectService,
    tickets as unknown as TicketService,
    {
      instance: () => DEFAULT_SETTINGS,
      forUser: () => DEFAULT_SETTINGS,
    } as unknown as SettingsService,
    { cli: () => SERVER_ACCOUNT },
    apksDir,
    { warn: () => undefined } as unknown as FastifyBaseLogger,
    async () => forge,
  )
})

const types = () => events.map((e) => e.type)

describe('ForgeService', () => {
  it('retrouve la PR par la branche du ticket et signale l’échec de la CI une seule fois', async () => {
    forge.checks_ = [
      { name: 'build', state: 'success' },
      { name: 'lint', state: 'failure' },
    ]
    const status = await service.refresh('carnet', 41)
    expect(status).toMatchObject({ number: 7, state: 'open', ci: 'failure' })
    expect(ticket.prUrl).toBe(forge.pr.url)
    expect(types()).toEqual(['pr.created', 'forge.updated', 'ci.failed'])
    expect(events.at(-1)).toMatchObject({ type: 'ci.failed', checks: ['lint'] })
    expect(service.summary('carnet', 41)).toBe('PR #7 ouverte · CI échouée (lint)')

    events = []
    await service.refresh('carnet', 41)
    expect(types()).toEqual([])
  })

  it('récupère l’APK de la CI, le sert, puis termine le ticket à la fusion', async () => {
    forge.checks_ = [{ name: 'build', state: 'pending' }]
    await service.refresh('carnet', 41)
    expect(service.get('carnet', 41)?.apk).toBeUndefined()

    forge.checks_ = [{ name: 'build', state: 'success' }]
    forge.artifacts_ = [
      { id: '1', name: 'test-results' },
      { id: '2', name: 'apk-docs' },
      { id: '3', name: 'app-debug' },
    ]
    events = []
    const status = await service.refresh('carnet', 41)
    expect(forge.downloads).toEqual(['apk-docs', 'app-debug'])
    expect(status?.apk).toMatchObject({ fileName: 'app-debug.apk', size: 1, sha: 'aaa' })
    expect(types()).toEqual(['forge.updated', 'apk.ready'])

    const token = status!.apk!.downloadPath.split('/')[3]!
    const file = service.apkFile(token)
    expect(file?.fileName).toBe('app-debug.apk')
    expect([...readFileSync(file!.path)]).toEqual([42])

    // Same commit: the APK is not downloaded again.
    await service.refresh('carnet', 41)
    expect(forge.downloads).toHaveLength(2)

    forge.pr = { ...forge.pr, state: 'merged' }
    events = []
    await service.refresh('carnet', 41)
    expect(types()).toEqual(['forge.updated', 'pr.merged'])
    expect(ticket.status).toBe('done')
  })

  it('garde l’erreur de la forge sur une PR connue', async () => {
    ticket = { ...ticket, prUrl: forge.pr.url }
    forge.getPullRequest = async () => {
      throw Object.assign(new Error('Bad credentials'), { status: 401 })
    }
    const status = await service.refresh('carnet', 41)
    expect(status).toMatchObject({ number: 7, error: 'Jeton refusé par la forge (401)' })
  })
})

describe('ForgeService.createRepository', () => {
  it('crée le projet avec tous ses réglages, sans ceux du dépôt', async () => {
    const created: unknown[] = []
    const projects = {
      list: () => [],
      availableId: (name: string) => name,
      create: (input: unknown) => {
        created.push(input)
        return project
      },
    }
    const git: ProjectGitSettings = {
      userName: 'Robot',
      userEmail: 'robot@example.com',
      commitFormat: 'conventional',
      language: '',
    }
    const creator = new ForgeService(
      openDatabase({
        dbFile: join(mkdtempSync(join(tmpdir(), 'kanbrigade-forge-')), 'kanbrigade.db'),
        migrationsDir: resolve(import.meta.dirname, '../../drizzle'),
      }),
      new EventBus(),
      projects as unknown as ProjectService,
      {} as TicketService,
      {
        forUser: () => ({ ...DEFAULT_SETTINGS, githubToken: 'jeton' }),
      } as unknown as SettingsService,
      { cli: () => SERVER_ACCOUNT },
      apksDir,
      { info: () => undefined, warn: () => undefined } as unknown as FastifyBaseLogger,
    )
    await creator.createRepository({
      forge: 'github',
      name: 'potager',
      visibility: 'public',
      mise: true,
      git,
      android: true,
      autoRun: true,
    })
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({
      repoUrl: 'https://github.com/moi/potager.git',
      name: 'potager',
      defaultBranch: 'main',
      mise: true,
      git,
      android: true,
      autoRun: true,
    })
  })
})
