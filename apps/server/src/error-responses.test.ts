import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DEFAULT_PROJECT_PREVIEW } from '@kanbrigade/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp, type App } from './app.js'
import { config, type Config } from './config.js'
import { ForgeError } from './forges/forge-client.js'
import type { ForgeConnector } from './forges/forge-service.js'

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-errors-'))
let app: App
/** What the fake forge does; each test sets it. */
let connect: ForgeConnector

async function until<T>(read: () => Promise<T>, ok: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const value = await read()
    if (ok(value)) return value
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('timed out')
}

beforeAll(async () => {
  // A local repository whose URL reads as GitHub's, so that the forge is queried.
  const repo = join(dir, 'github.com', 'moi', 'carnet')
  mkdirSync(repo, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  execFileSync(
    'git',
    ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'],
    { cwd: repo },
  )

  const dataDir = join(dir, 'data')
  const appConfig: Config = {
    ...config,
    logLevel: 'silent',
    dataDir,
    dbFile: join(dataDir, 'kanbrigade.db'),
    projectsDir: join(dataDir, 'projects'),
    reposDir: join(dataDir, 'repos'),
    worktreesDir: join(dataDir, 'worktrees'),
    harnessesDir: join(dataDir, 'harnesses'),
    toolsDir: join(dataDir, 'tools'),
    migrationsDir: resolve(import.meta.dirname, '../drizzle'),
    webDistDir: undefined,
  }
  app = await buildApp(appConfig, {
    runners: [],
    forgeConnector: (target, settings, account) => connect(target, settings, account),
  })
  await app.inject({
    method: 'POST',
    url: '/api/projects',
    payload: {
      repoUrl: `file://${repo}`,
      name: 'carnet',
      preview: { ...DEFAULT_PROJECT_PREVIEW, root: 'web' },
    },
  })
  await until(
    async () => (await app.inject({ method: 'GET', url: '/api/projects/carnet' })).json(),
    (p: { status: string }) => p.status === 'ready',
  )
  await app.inject({
    method: 'POST',
    url: '/api/projects/carnet/tickets',
    payload: { title: 'Écran de connexion' },
  })
})

afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

const refresh = () =>
  app.inject({ method: 'POST', url: '/api/projects/carnet/tickets/1/forge/refresh' })

describe('expected business errors', () => {
  it('answers 422 with the reason when the forge is not configured', async () => {
    connect = async () => {
      throw new ForgeError('forgeNoGithubToken')
    }
    const response = await refresh()
    expect(response.statusCode).toBe(422)
    expect(response.json()).toEqual({
      error: 'No GitHub token: Settings › Forges and CI, or `gh auth login`',
      code: 'forgeNoGithubToken',
    })
  })

  it('answers 422 with the reason when the forge cannot be reached', async () => {
    connect = async () => {
      throw new Error('getaddrinfo ENOTFOUND api.github.com\n    at …')
    }
    const response = await refresh()
    expect(response.statusCode).toBe(422)
    expect(response.json()).toEqual({
      error: 'getaddrinfo ENOTFOUND api.github.com',
      code: 'forgeFailed',
      params: { detail: 'getaddrinfo ENOTFOUND api.github.com' },
    })
  })

  it('answers 400 with the code of a shared schema check', async () => {
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/projects/carnet/tickets/1',
      payload: { branch: '--upload-pack=touch' },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ code: 'gitArgumentDash' })
  })

  it('answers 400 with a code for an invalid commit email', async () => {
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      payload: {
        git: {
          userName: '',
          userEmail: 'not-an-email',
          commitFormat: 'conventional',
          language: '',
        },
      },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({ error: 'Invalid email address', code: 'invalidEmail' })
  })

  it('answers 404 with a code for a missing resource', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/projects/carnet/tickets/99' })
    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: 'Ticket not found', code: 'ticketNotFound' })
  })

  it('answers 422 when the preview is misconfigured', async () => {
    const preview = '/api/projects/carnet/tickets/1/preview'
    // The first start creates the worktree, then fails in the background.
    expect((await app.inject({ method: 'POST', url: preview })).statusCode).toBe(202)
    await until(
      async () => (await app.inject({ method: 'GET', url: preview })).json(),
      (p: { status: string }) => p.status === 'error',
    )

    const response = await app.inject({ method: 'POST', url: preview })
    expect(response.statusCode).toBe(422)
    expect(response.json()).toEqual({
      error: 'Folder web missing from the worktree',
      code: 'previewRootMissing',
      params: { root: 'web' },
    })
  })
})
