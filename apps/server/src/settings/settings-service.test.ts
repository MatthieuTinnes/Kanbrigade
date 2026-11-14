import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  BUILTIN_PROFILES,
  DEFAULT_USER_ID,
  DEFAULT_SETTINGS,
  emptyMcpServer,
  INSTANCE_SETTING_KEYS,
  SECRET_MASK,
  UpdateSettingsBody,
} from '@kanbrigade/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, type Db } from '../db/client.js'
import { settings as settingsTable, users, userSettings } from '../db/schema.js'
import { SettingsService } from './settings-service.js'

const pickInstance = (settings: typeof DEFAULT_SETTINGS) =>
  Object.fromEntries(INSTANCE_SETTING_KEYS.map((key) => [key, settings[key]]))

const U = DEFAULT_USER_ID
const ADMIN = { admin: true }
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
  it('only resets the stored setting the schema no longer accepts', () => {
    const warnings: unknown[] = []
    service = new SettingsService(db, { warn: (...args: unknown[]) => warnings.push(args) })
    db.insert(userSettings).values({ userId: U, key: 'githubToken', value: 'ghp_kept' }).run()
    db.insert(userSettings).values({ userId: U, key: 'harnessModels', value: 42 }).run()
    const settings = service.forUser(U)
    expect(settings.githubToken).toBe('ghp_kept')
    expect(settings.harnessModels).toEqual(DEFAULT_SETTINGS.harnessModels)
    service.forUser(U)
    expect(warnings).toHaveLength(1)
  })

  it('gives the built-in agent profiles to settings saved before the library', () => {
    db.insert(settingsTable).values({ key: 'parallelism', value: 2 }).run()
    const settings = service.forUser(U)
    expect(settings.parallelism).toBe(2)
    expect(settings.agentProfiles).toEqual(DEFAULT_SETTINGS.agentProfiles)
  })

  it('carries the former application prompts over to the built-in profiles', () => {
    db.insert(userSettings)
      .values({ userId: U, key: 'agentPrompts', value: { dev: 'Write tests first.' } })
      .run()
    const profiles = service.forUser(U).agentProfiles
    expect(profiles.map((p) => [p.id, p.prompt])).toEqual([
      ['spec', ''],
      ['dev', 'Write tests first.'],
      ['review', ''],
    ])
  })

  it('saves the profiles and keeps the built-in ones', () => {
    const audit = { ...BUILTIN_PROFILES[2]!, id: 'audit', name: 'Audit', prompt: 'Be strict.' }
    service.update(U, { agentProfiles: [audit] }, ADMIN)
    expect(service.forUser(U).agentProfiles.map((p) => p.id)).toEqual([
      'spec',
      'dev',
      'review',
      'audit',
    ])
    expect(service.forUser(U).agentProfiles[3]).toEqual(audit)
  })

  it('refuses a change a guard rejects', () => {
    service.guard((patch) => {
      if (patch.parallelism === 1) throw new Error('refused')
    })
    expect(() => service.update(U, { parallelism: 1 }, ADMIN)).toThrow('refused')
    expect(service.forUser(U).parallelism).toBe(DEFAULT_SETTINGS.parallelism)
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
    const masked = service.update(U, { mcpServers: [jira, local] }, ADMIN).mcpServers
    expect(masked[0]!.headers).toEqual([
      { name: 'Authorization', value: SECRET_MASK },
      { name: 'X-Empty', value: '' },
    ])
    expect(masked[1]!.env).toEqual([{ name: 'TOKEN', value: SECRET_MASK }])
    expect(JSON.stringify(service.getPublic(U))).not.toMatch(/Bearer secret|abc/)

    // The browser sends back the masks, with a new header.
    masked[0]!.headers.push({ name: 'X-New', value: 'new' })
    service.update(U, { mcpServers: masked }, ADMIN)
    const stored = service.forUser(U).mcpServers
    expect(stored[0]!.headers).toEqual([
      { name: 'Authorization', value: 'Bearer secret' },
      { name: 'X-Empty', value: '' },
      { name: 'X-New', value: 'new' },
    ])
    expect(stored[1]!.env).toEqual([{ name: 'TOKEN', value: 'abc' }])
  })

  it('keeps each user’s settings apart, over the instance’s shared ones', () => {
    db.insert(users)
      .values({ id: 'bob', issuer: 'https://sso', subject: 'bob', login: 'bob', name: 'Bob' })
      .run()
    service.update(U, { language: 'en', parallelism: 2 }, ADMIN)
    service.update('bob', { language: 'fr', parallelism: 2 }, { admin: false })
    expect(service.forUser(U)).toMatchObject({ language: 'en', parallelism: 2 })
    expect(service.forUser('bob')).toMatchObject({ language: 'fr', parallelism: 2 })
    expect(service.instance()).toEqual({ ...pickInstance(DEFAULT_SETTINGS), parallelism: 2 })
  })

  it('refuses a change of the instance’s settings to a non-admin', () => {
    expect(() => service.update('bob', { parallelism: 5 }, { admin: false })).toThrow(
      /administrateurs/,
    )
    service.update(U, { publicUrl: 'http://kb.lan' }, ADMIN)
    // Sent back unchanged, as the settings page does: accepted, nothing changes.
    expect(() =>
      service.update('bob', { publicUrl: 'http://kb.lan', ciPollMinutes: 2 }, { admin: false }),
    ).not.toThrow()
    expect(service.instance()).toMatchObject({ publicUrl: 'http://kb.lan', ciPollMinutes: 2 })
  })

  it('keeps each user’s forge tokens', () => {
    db.insert(users)
      .values({ id: 'bob', issuer: 'https://sso', subject: 'bob', login: 'bob', name: 'Bob' })
      .run()
    service.update(U, { githubToken: 'ghp_alice' }, ADMIN)
    service.update(
      'bob',
      { githubToken: 'ghp_bob', gitlabUrl: 'https://git.bob' },
      { admin: false },
    )
    expect(service.forUser(U)).toMatchObject({ githubToken: 'ghp_alice', gitlabUrl: '' })
    expect(service.forUser('bob')).toMatchObject({
      githubToken: 'ghp_bob',
      gitlabUrl: 'https://git.bob',
    })
    expect(service.getPublic('bob').githubToken).toBe(SECRET_MASK)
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
