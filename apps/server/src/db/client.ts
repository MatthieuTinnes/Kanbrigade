import { existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import type { Config } from '../config.js'
import * as schema from './schema.js'

export function openDatabase(config: Pick<Config, 'dbFile' | 'migrationsDir'>) {
  mkdirSync(dirname(config.dbFile), { recursive: true })
  const sqlite = new Database(config.dbFile)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')

  const db = drizzle({ client: sqlite, schema })
  // Without its migrations, the server would run against an outdated schema and fail later.
  if (!existsSync(config.migrationsDir)) {
    sqlite.close()
    throw new Error(`migrations not found in ${config.migrationsDir} (MIGRATIONS_DIR)`)
  }
  migrate(db, { migrationsFolder: config.migrationsDir })
  return db
}

export type Db = ReturnType<typeof openDatabase>
