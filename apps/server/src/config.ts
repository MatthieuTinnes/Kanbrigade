import { resolve } from 'node:path'

const dataDir = resolve(process.env.DATA_DIR ?? './data')

export const config = {
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? '127.0.0.1',
  logLevel: process.env.LOG_LEVEL ?? 'info',
  isProduction: process.env.NODE_ENV === 'production',
  dataDir,
  dbFile: resolve(dataDir, 'kanbrigade.db'),
  ticketsDir: resolve(dataDir, 'tickets'),
  migrationsDir: resolve(process.env.MIGRATIONS_DIR ?? './drizzle'),
  webDistDir: process.env.WEB_DIST_DIR ? resolve(process.env.WEB_DIST_DIR) : undefined,
}

export type Config = typeof config
