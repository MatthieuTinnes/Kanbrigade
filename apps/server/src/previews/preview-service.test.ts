import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_PROJECT_PREVIEW,
  type Preview,
  type PreviewServerMessage,
  type Project,
  type ProjectPreview,
  type Ticket,
} from '@kanbrigade/shared'
import type { FastifyBaseLogger } from 'fastify'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import type { BrowserService } from '../browser/browser-service.js'
import type { BrowserTab, TabViewer } from '../browser/browser-tab.js'
import { EventBus } from '../events/event-bus.js'
import { PreviewService } from './preview-service.js'

const root = mkdtempSync(join(tmpdir(), 'kanbrigade-previews-'))
const log = { info() {}, warn() {} } as unknown as FastifyBaseLogger

/** Like Vite: prints its address in color, on `::1` only, on a port of its own (no `$PORT`). */
const SERVER = `
const server = require('node:http').createServer((_, res) => res.end('app ' + process.env.PORT))
server.listen(0, '::1', () => {
  console.log('  Local:   \\x1b[36mhttp://localhost:\\x1b[1m' + server.address().port + '\\x1b[22m/\\x1b[39m')
})
`

let worktree = ''
let worktreeCreated = true
let preview: ProjectPreview = DEFAULT_PROJECT_PREVIEW
const events = new EventBus()
const updates: Preview[] = []
events.subscribe((event) => {
  if (event.type === 'preview.updated') updates.push(event.preview)
})
const opened: string[] = []
const tab = { attach() {}, detach() {}, handle: async () => {}, close: async () => {} }
const previews = new PreviewService(
  {
    get: () => ({ id: 'site', status: 'ready', mise: false, android: false, preview }) as Project,
  },
  {
    get: async () => ({ id: 1, slug: 'accueil' }) as Ticket,
    update: async () => ({ id: 1, slug: 'accueil', branch: 'ticket/1-accueil' }) as Ticket,
  },
  {
    ensureWorktree: async () => ({ dir: worktree, branch: 'ticket/1-accueil' }),
    // Not created yet: `ensureWorktree` creates it once the preview starts.
    worktreeDir: () => (worktreeCreated ? worktree : join(root, 'absent')),
  },
  {
    ensure: async () => true,
    ready: () => true,
    get: () => ({ id: 'mise', status: 'ready', targetVersion: '', system: false }),
    installVersions: async () => {},
    packageManager: async () => undefined,
    androidSdk: () => undefined,
  },
  {
    openTab: async (url: string) => {
      opened.push(url)
      return tab as unknown as BrowserTab
    },
  } satisfies Pick<BrowserService, 'openTab'>,
  events,
  join(root, 'previews'),
  3999,
  log,
)

function repo(files: Record<string, string>) {
  worktree = mkdtempSync(join(root, 'repo-'))
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(worktree, name), content)
  }
}

async function settled(): Promise<Preview> {
  for (let i = 0; i < 200; i++) {
    const current = previews.get('site', 1)
    if (current.status === 'running' || current.status === 'error') return current
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('preview still starting')
}

afterEach(async () => {
  await previews.stop('site', 1)
  updates.length = 0
})
afterAll(async () => {
  await previews.shutdown()
  rmSync(root, { recursive: true, force: true })
})

describe('PreviewService', () => {
  it('serves a static site from the worktree, then stops it', async () => {
    preview = DEFAULT_PROJECT_PREVIEW
    repo({ 'index.html': '<h1>Flappy</h1>' })
    expect((await previews.start('site', 1)).status).toBe('installing')
    const running = await settled()
    expect(running).toMatchObject({ status: 'running', type: 'static' })

    const response = await fetch(running.url!)
    expect(await response.text()).toBe('<h1>Flappy</h1>')
    expect(response.headers.get('cache-control')).toBe('no-cache')

    await previews.stop('site', 1)
    expect(previews.get('site', 1).status).toBe('stopped')
    expect(updates.at(-1)?.status).toBe('stopped')
    await expect(fetch(running.url!)).rejects.toThrow()
  })

  it('finds the port the server prints, and shows the app to the viewer', async () => {
    preview = { ...DEFAULT_PROJECT_PREVIEW, type: 'command', command: 'node server.js' }
    repo({ 'server.js': SERVER })
    await previews.start('site', 1)
    const running = await settled()
    expect(running.status).toBe('running')
    // Chrome tries `::1` too; fetch only the first address of `localhost`.
    const ipv6 = running.url!.replace('localhost', '[::1]')
    expect(await (await fetch(ipv6)).text()).toMatch(/^app \d+$/)

    const messages: PreviewServerMessage[] = []
    const viewer: TabViewer = {
      frame: async () => {},
      send: (message) => messages.push(message),
      close: () => {},
    }
    const attached = previews.attach('site', 1, viewer)
    await attached.handle({
      type: 'viewport',
      width: 400,
      height: 300,
      deviceScaleFactor: 1,
      mobile: false,
    })
    expect(opened.at(-1)).toBe(running.url)
    const logs = messages.flatMap((m) => (m.type === 'log' ? [m.text] : [])).join('')
    expect(logs).toContain('$ node server.js')
    expect(logs).toContain(`Local:   ${running.url}`)
    attached.detach()

    await previews.stop('site', 1)
    await new Promise((resolve) => setTimeout(resolve, 200))
    await expect(fetch(ipv6)).rejects.toThrow()
  })

  it('reports the failed install, then starts again once fixed', async () => {
    preview = { ...DEFAULT_PROJECT_PREVIEW, type: 'command', install: 'exit 3', command: 'true' }
    repo({})
    await previews.start('site', 1)
    expect(await settled()).toMatchObject({
      status: 'error',
      error: { code: 'previewCommandFailed', params: { command: 'exit 3', code: 3 } },
    })

    preview = { ...DEFAULT_PROJECT_PREVIEW, type: 'command', command: 'exit 0' }
    await previews.start('site', 1)
    expect((await settled()).error).toEqual({
      code: 'previewServerExitedNoPort',
      params: { reason: 'code 0' },
    })
  })

  it('writes the preview files before the install, never over an existing one', async () => {
    preview = {
      ...DEFAULT_PROJECT_PREVIEW,
      type: 'command',
      root: 'api',
      // The app reads the file from the repository root, like `dotenv -e ../.env`.
      install: 'grep -q DATABASE_URL=file ../.env',
      command: 'node server.js',
      files: [
        { path: '.env', content: 'DATABASE_URL=file:dev.db\n' },
        { path: 'api/config.local.json', content: '{"secret":true}' },
      ],
    }
    repo({})
    execFileSync('git', ['init', '-q', worktree])
    mkdirSync(join(worktree, 'api'))
    writeFileSync(join(worktree, 'api/server.js'), SERVER)
    writeFileSync(join(worktree, 'api/config.local.json'), '{}')
    await previews.start('site', 1)
    expect((await settled()).status).toBe('running')

    const messages: PreviewServerMessage[] = []
    const viewer: TabViewer = {
      frame: async () => {},
      send: (message) => messages.push(message),
      close: () => {},
    }
    previews.attach('site', 1, viewer).detach()
    const logs = messages.flatMap((m) => (m.type === 'log' ? [m.text] : [])).join('')
    expect(logs).toContain('File .env written by Kanbrigade')
    expect(logs).toContain('File api/config.local.json not written: file already in the worktree')
    expect(logs.indexOf('File .env')).toBeLessThan(logs.indexOf('$ grep'))
    expect(readFileSync(join(worktree, 'api/config.local.json'), 'utf8')).toBe('{}')
  })

  it('needs a ready project and an app it can recognize', async () => {
    preview = DEFAULT_PROJECT_PREVIEW
    repo({})
    mkdirSync(join(worktree, 'src'))
    await expect(previews.start('site', 1)).rejects.toMatchObject({
      statusCode: 422,
      code: 'previewTypeUnknown',
    })
    expect(previews.get('site', 1).status).toBe('stopped')
  })

  it('reports a misconfigured preview in its status when the worktree is not there yet', async () => {
    preview = { ...DEFAULT_PROJECT_PREVIEW, root: 'web' }
    repo({})
    worktreeCreated = false
    try {
      expect((await previews.start('site', 1)).status).toBe('installing')
    } finally {
      worktreeCreated = true
    }
    expect((await settled()).error).toEqual({
      code: 'previewRootMissing',
      params: { root: 'web' },
    })
  })
})

describe('PreviewService state', () => {
  it('lists the tickets with a state folder, and erases it once the preview stops', async () => {
    preview = DEFAULT_PROJECT_PREVIEW
    repo({ 'index.html': '<h1>Flappy</h1>' })
    await previews.start('site', 1)
    await settled()
    expect(await previews.stateTickets('site')).toEqual([1])

    await previews.removeState('site', 1)

    expect(previews.get('site', 1).status).toBe('stopped')
    expect(existsSync(join(root, 'previews', 'site', 'ticket-1'))).toBe(false)
    expect(await previews.stateTickets('site')).toEqual([])
  })
})
