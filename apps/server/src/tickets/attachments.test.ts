import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  MAX_ATTACHMENT_SIZE,
  type AgentRun,
  type ServerEvent,
  type Ticket,
  type TicketAttachment,
} from '@kanbrigade/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AgentRunContext, AgentRunner } from '../agents/agent-runner.js'
import { buildApp, type App } from '../app.js'
import { config, type Config } from '../config.js'

type ToolResult = Awaited<ReturnType<Client['callTool']>>

/** Fake agent: calls the attachment tools of the platform MCP server, then finishes. */
class McpRunner implements AgentRunner {
  readonly kind = 'claude' as const
  results: Record<string, ToolResult> = {}

  async run(ctx: AgentRunContext) {
    const client = new Client({ name: 'test', version: '0.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(ctx.mcpUrl)))
    try {
      const { tools } = await client.listTools()
      this.results.tools = { content: tools.map((t) => ({ type: 'text', text: t.name })) }
      this.results.ticket = await client.callTool({ name: 'get_ticket', arguments: {} })
      for (const name of ['shot.png', 'notes.txt', 'absent.txt']) {
        this.results[name] = await client.callTool({ name: 'get_attachment', arguments: { name } })
      }
    } finally {
      await client.close()
    }
    return { summary: 'ok' }
  }
}

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-attachments-'))
const runner = new McpRunner()
const events: ServerEvent[] = []
let app: App
let socket: WebSocket

const base = '/api/projects/carnet/tickets/1'
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

function multipart(files: { name: string; data: Buffer }[]) {
  const boundary = '----kanbrigade-test'
  const parts = files.flatMap((file) => [
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${file.name}"\r\n` +
        'Content-Type: application/octet-stream\r\n\r\n',
    ),
    file.data,
    Buffer.from('\r\n'),
  ])
  return {
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([...parts, Buffer.from(`--${boundary}--\r\n`)]),
  }
}

const upload = (files: { name: string; data: Buffer }[]) =>
  app.inject({ method: 'POST', url: `${base}/attachments`, ...multipart(files) })

async function until<T>(read: () => Promise<T>, ok: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const value = await read()
    if (ok(value)) return value
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('timed out')
}

const get = async <T>(url: string) => (await app.inject({ method: 'GET', url })).json<T>()

beforeAll(async () => {
  const repo = join(dir, 'repo')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init')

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
    migrationsDir: resolve(import.meta.dirname, '../../drizzle'),
    webDistDir: undefined,
  }
  app = await buildApp(appConfig, { runners: [runner] })
  // The fake agent reaches the MCP server over HTTP, at the address the app listens on.
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  appConfig.internalUrl = address
  socket = new WebSocket(`${address.replace(/^http/, 'ws')}/ws`)
  socket.addEventListener('message', (message) => events.push(JSON.parse(String(message.data))))
  await new Promise((r) => socket.addEventListener('open', r, { once: true }))

  await app.inject({
    method: 'POST',
    url: '/api/projects',
    payload: {
      repoUrl: repo,
      name: 'carnet',
      defaultAgents: { spec: 'claude', dev: 'claude', review: 'claude' },
    },
  })
  await until(
    () => get<{ status: string }>('/api/projects/carnet'),
    (p) => p.status === 'ready',
  )
  await app.inject({
    method: 'POST',
    url: '/api/projects/carnet/tickets',
    payload: { title: 'Écran de connexion' },
  })
})

afterAll(async () => {
  socket?.close()
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('ticket attachments', () => {
  it('uploads several files and emits ticket.updated', async () => {
    const response = await upload([
      { name: 'shot.png', data: PNG },
      { name: 'notes.txt', data: Buffer.from('Le bouton est caché.\n') },
    ])
    expect(response.statusCode).toBe(201)
    expect(response.json<TicketAttachment[]>().map((a) => [a.name, a.kind])).toEqual([
      ['shot.png', 'image'],
      ['notes.txt', 'text'],
    ])
    const ticket = await get<Ticket>(base)
    expect(ticket.attachments.map((a) => a.name).sort()).toEqual(['notes.txt', 'shot.png'])
    const updated = await until(
      async () => events.filter((e) => e.type === 'ticket.updated'),
      (list) => list.length > 0,
    )
    expect(updated.at(-1)).toMatchObject({ projectId: 'carnet', ticket: { id: 1 } })
    expect(
      (updated.at(-1) as Extract<ServerEvent, { type: 'ticket.updated' }>).ticket.attachments,
    ).toHaveLength(2)

    // A duplicate gets a suffix.
    const again = await upload([{ name: 'notes.txt', data: Buffer.from('bis') }])
    expect(again.json<TicketAttachment[]>()[0]?.name).toBe('notes-1.txt')
  })

  it('refuses other types (400) and files over 10 MB (413)', async () => {
    const svg = await upload([{ name: 'logo.svg', data: Buffer.from('<svg/>') }])
    expect(svg.statusCode).toBe(400)
    expect(svg.json<{ error: string }>().error).toContain('Type de fichier non pris en charge')

    const big = await upload([{ name: 'big.log', data: Buffer.alloc(MAX_ATTACHMENT_SIZE + 1) }])
    expect(big.statusCode).toBe(413)
    expect(big.json<{ error: string }>().error).toContain('10 Mo maximum')

    const ticket = await get<Ticket>(base)
    expect(ticket.attachments.map((a) => a.name)).not.toContain('big.log')
  })

  it('serves an attachment with its type', async () => {
    const image = await app.inject({ method: 'GET', url: `${base}/attachments/shot.png` })
    expect(image.statusCode).toBe(200)
    expect(image.headers['content-type']).toBe('image/png')
    expect(image.headers['content-disposition']).toMatch(/^inline/)
    expect(image.rawPayload.equals(PNG)).toBe(true)

    const text = await app.inject({ method: 'GET', url: `${base}/attachments/notes.txt` })
    expect(text.headers['content-disposition']).toMatch(/^attachment/)
    expect(text.body).toBe('Le bouton est caché.\n')

    const traversal = await app.inject({
      method: 'GET',
      url: `${base}/attachments/..%2F1-ecran-de-connexion.md`,
    })
    expect(traversal.statusCode).toBe(404)
  })

  it('hands attachments to the agent over MCP', async () => {
    const run = await app.inject({
      method: 'POST',
      url: `${base}/runs`,
      payload: { role: 'spec' },
    })
    await until(
      () => get<AgentRun>(`/api/runs/${run.json<AgentRun>().id}`),
      (r) => r.status === 'succeeded' || r.status === 'failed',
    )

    expect(runner.results.tools?.content).toContainEqual({ type: 'text', text: 'get_attachment' })
    const ticket = (runner.results.ticket?.content as { text: string }[])[0]!.text
    expect(ticket).toContain('## Pièces jointes')
    expect(ticket).toMatch(
      new RegExp(`- shot\\.png \\(image, image/png, 16 o\\) : /.*attachments/1/shot\\.png`),
    )
    expect(ticket).toContain('get_attachment')

    expect(runner.results['shot.png']?.content).toEqual([
      { type: 'image', data: PNG.toString('base64'), mimeType: 'image/png' },
    ])
    expect(runner.results['notes.txt']?.content).toEqual([
      { type: 'text', text: 'Le bouton est caché.\n' },
    ])
    expect(runner.results['absent.txt']?.isError).toBe(true)
    expect(JSON.stringify(runner.results['absent.txt']?.content)).toContain('introuvable')
  })

  it('deletes an attachment', async () => {
    const response = await app.inject({ method: 'DELETE', url: `${base}/attachments/notes-1.txt` })
    expect(response.statusCode).toBe(204)
    const updated = await until(
      async () => events.filter((e) => e.type === 'ticket.updated').at(-1),
      (event) =>
        event?.type === 'ticket.updated' &&
        !event.ticket.attachments.some((a) => a.name === 'notes-1.txt'),
    )
    expect(updated).toBeDefined()
    const missing = await app.inject({ method: 'DELETE', url: `${base}/attachments/notes-1.txt` })
    expect(missing.statusCode).toBe(404)
    const ticket = await get<Ticket>(base)
    expect(ticket.attachments.map((a) => a.name)).not.toContain('notes-1.txt')
  })

  it('documents the routes in OpenAPI', async () => {
    const spec = await get<{ paths: Record<string, unknown> }>('/api/docs/json')
    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining([
        '/api/projects/{projectId}/tickets/{id}/attachments',
        '/api/projects/{projectId}/tickets/{id}/attachments/{name}',
      ]),
    )
  })
})
