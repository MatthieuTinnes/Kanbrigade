import { resolve } from 'node:path'

const dataDir = resolve(process.env.DATA_DIR ?? './data')
const port = Number(process.env.PORT ?? 3000)

export const config = {
  port,
  host: process.env.HOST ?? '127.0.0.1',
  logLevel: process.env.LOG_LEVEL ?? 'info',
  isProduction: process.env.NODE_ENV === 'production',
  dataDir,
  dbFile: resolve(dataDir, 'kanbrigade.db'),
  /** Tickets des projets rangés « dans Kanbrigade ». */
  projectsDir: resolve(dataDir, 'projects'),
  /** Clones des dépôts. */
  reposDir: resolve(dataDir, 'repos'),
  /** Un worktree Git par ticket. */
  worktreesDir: resolve(dataDir, 'worktrees'),
  /** APK récupérés dans les artefacts de CI. */
  apksDir: resolve(dataDir, 'apks'),
  /** State of the tickets' previews (Python virtualenvs). */
  previewsDir: resolve(dataDir, 'previews'),
  /** Harnais de code installés à la demande (paquets npm). */
  harnessesDir: resolve(dataDir, 'harnesses'),
  /** CLI des forges (`gh`, `glab`) installés à la demande, dans `tools/bin`. */
  toolsDir: resolve(dataDir, 'tools'),
  migrationsDir: resolve(process.env.MIGRATIONS_DIR ?? './drizzle'),
  webDistDir: process.env.WEB_DIST_DIR ? resolve(process.env.WEB_DIST_DIR) : undefined,
  /** Adresse à laquelle les agents joignent le serveur MCP de la plateforme. */
  internalUrl: process.env.INTERNAL_URL ?? `http://127.0.0.1:${port}`,
}

export type Config = typeof config
