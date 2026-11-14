import { resolve } from 'node:path'
import { readAuthConfig, type AuthConfig } from './auth/auth-config.js'

const dataDir = resolve(process.env.DATA_DIR ?? './data')
const port = Number(process.env.PORT ?? 3000)

export const config = {
  port,
  host: process.env.HOST ?? '127.0.0.1',
  logLevel: process.env.LOG_LEVEL ?? 'info',
  isProduction: process.env.NODE_ENV === 'production',
  dataDir,
  dbFile: resolve(dataDir, 'kanbrigade.db'),
  /** Tickets of the projects stored "in Kanbrigade". */
  projectsDir: resolve(dataDir, 'projects'),
  /** Repository clones. */
  reposDir: resolve(dataDir, 'repos'),
  /** One git worktree per ticket. */
  worktreesDir: resolve(dataDir, 'worktrees'),
  /** APKs fetched from CI artifacts. */
  apksDir: resolve(dataDir, 'apks'),
  /** State of the tickets' previews (Python virtualenvs). */
  previewsDir: resolve(dataDir, 'previews'),
  /** Coding harnesses installed on demand (npm packages). */
  harnessesDir: resolve(dataDir, 'harnesses'),
  /** Library of agent skills, one folder per skill. */
  skillsDir: resolve(dataDir, 'skills'),
  /** Forge CLIs (`gh`, `glab`) installed on demand, in `tools/bin`. */
  toolsDir: resolve(dataDir, 'tools'),
  migrationsDir: resolve(process.env.MIGRATIONS_DIR ?? './drizzle'),
  webDistDir: process.env.WEB_DIST_DIR ? resolve(process.env.WEB_DIST_DIR) : undefined,
  /** Address at which the agents reach the platform MCP server. */
  internalUrl: process.env.INTERNAL_URL ?? `http://127.0.0.1:${port}`,
  /**
   * Contact of the instance for the browsers' push services (an https: URL or a mailto:
   * address). Unset: the public address if it is https, else the project's page.
   */
  vapidSubject: process.env.VAPID_SUBJECT ?? '',
  /**
   * Single-user mode: the host names the interface may be reached at, besides `localhost`, the IP
   * addresses and the public address of the settings (`*`: any). Others are refused, against DNS
   * rebinding.
   */
  allowedHosts: (process.env.ALLOWED_HOSTS ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean),
  /** Single user, or several users logged in through the OIDC SSO (`MULTI_USER`). */
  auth: readAuthConfig(process.env) as AuthConfig,
}

export type Config = typeof config

// Read once above: the agents, previews and terminals inherit the server's environment, and must
// not find the SSO's client secret there.
delete process.env.OIDC_CLIENT_SECRET
