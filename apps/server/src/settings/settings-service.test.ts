import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DEFAULT_SETTINGS } from '@kanbrigade/shared'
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
})
