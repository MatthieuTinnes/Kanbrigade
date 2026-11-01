import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  DEFAULT_SETTINGS,
  emptyMcpServer,
  SECRET_MASK,
  UpdateSettingsBody,
} from '@kanbrigade/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, type Db } from '../db/client.js'
import { settings as settingsTable } from '../db/schema.js'
import { SettingsService } from './settings-service.js'

let db: Db
let service: SettingsService

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-settings-'))
  db = openDatabase({
    dbFile: join(dir, 'kanbrigade.db'),
    migrationsDir: resolve(import.meta.dirname, '../../drizzle'),
  })
  service = new SettingsService(db)
})

describe('SettingsService', () => {
  it('applies the default agent prompts to settings saved before they existed', () => {
    db.insert(settingsTable).values({ key: 'parallelism', value: 2 }).run()
    const settings = service.get()
    expect(settings.parallelism).toBe(2)
    expect(settings.agentPrompts).toEqual(DEFAULT_SETTINGS.agentPrompts)
  })

  it('merges partially stored agent prompts with their defaults', () => {
    db.insert(settingsTable)
      .values({ key: 'agentPrompts', value: { dev: 'Write tests first.' } })
      .run()
    expect(service.get().agentPrompts).toEqual({
      spec: '',
      dev: 'Write tests first.',
      review: '',
    })
  })

  it('saves the agent prompts', () => {
    const agentPrompts = { spec: '', dev: '', review: 'Be strict.' }
    service.update({ agentPrompts })
    expect(service.get().agentPrompts).toEqual(agentPrompts)
  })

  it('masks the MCP header and env values and keeps them when the mask comes back', () => {
    const jira = {
      ...emptyMcpServer(),
      name: 'jira',
      url: 'https://jira.example/mcp',
      headers: [
        { name: 'Authorization', value: 'Bearer secret' },
        { name: 'X-Empty', value: '' },
      ],
    }
    const local = {
      ...emptyMcpServer(),
      name: 'local',
      transport: 'stdio' as const,
      command: 'uvx',
      env: [{ name: 'TOKEN', value: 'abc' }],
    }
    const masked = service.update({ mcpServers: [jira, local] }).mcpServers
    expect(masked[0]!.headers).toEqual([
      { name: 'Authorization', value: SECRET_MASK },
      { name: 'X-Empty', value: '' },
    ])
    expect(masked[1]!.env).toEqual([{ name: 'TOKEN', value: SECRET_MASK }])
    expect(JSON.stringify(service.getPublic())).not.toMatch(/Bearer secret|abc/)

    // The browser sends back the masks, with a new header.
    masked[0]!.headers.push({ name: 'X-New', value: 'new' })
    service.update({ mcpServers: masked })
    const stored = service.get().mcpServers
    expect(stored[0]!.headers).toEqual([
      { name: 'Authorization', value: 'Bearer secret' },
      { name: 'X-Empty', value: '' },
      { name: 'X-New', value: 'new' },
    ])
    expect(stored[1]!.env).toEqual([{ name: 'TOKEN', value: 'abc' }])
  })

  it('rejects a reserved, invalid or duplicate MCP server name', () => {
    const server = { ...emptyMcpServer(), url: 'https://x.example/mcp' }
    for (const names of [['kanbrigade'], ['kanbrigade_x'], ['a b'], ['a', 'a']]) {
      const body = { mcpServers: names.map((name) => ({ ...server, name })) }
      expect(UpdateSettingsBody.safeParse(body).success).toBe(false)
    }
    expect(UpdateSettingsBody.safeParse({ mcpServers: [{ ...server, name: 'ok' }] }).success).toBe(
      true,
    )
  })
})
