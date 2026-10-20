import type { ForgeTokenStatus, Settings } from '@kanbrigade/shared'
import { tryExec } from '../lib/exec.js'

export interface ForgeCredentials {
  token: string
  source: NonNullable<ForgeTokenStatus['source']>
}

const CLI_CACHE_MS = 5 * 60_000
const cliCache = new Map<string, { value: string | undefined; at: number }>()

/** Jeton déjà connu de `gh` ou `glab` (les agents s'en servent pour ouvrir les PR). */
async function cliToken(command: string, args: string[]): Promise<string | undefined> {
  const key = [command, ...args].join(' ')
  const cached = cliCache.get(key)
  if (cached && Date.now() - cached.at < CLI_CACHE_MS) return cached.value
  const value = (await tryExec(command, args, { timeoutMs: 10_000 }))?.trim() || undefined
  cliCache.set(key, { value, at: Date.now() })
  return value
}

/** Jeton GitHub : réglages, puis `GITHUB_TOKEN`/`GH_TOKEN`, puis `gh auth token`. */
export async function githubCredentials(
  settings: Pick<Settings, 'githubToken'>,
): Promise<ForgeCredentials | undefined> {
  if (settings.githubToken) return { token: settings.githubToken, source: 'settings' }
  const env = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
  if (env) return { token: env, source: 'env' }
  const cli = await cliToken('gh', ['auth', 'token'])
  return cli ? { token: cli, source: 'cli' } : undefined
}

/** Jeton GitLab : réglages, puis `GITLAB_TOKEN`, puis la configuration de `glab`. */
export async function gitlabCredentials(
  settings: Pick<Settings, 'gitlabToken'>,
  host: string,
): Promise<ForgeCredentials | undefined> {
  if (settings.gitlabToken) return { token: settings.gitlabToken, source: 'settings' }
  if (process.env.GITLAB_TOKEN) return { token: process.env.GITLAB_TOKEN, source: 'env' }
  const cli = await cliToken('glab', ['config', 'get', 'token', '--host', host])
  return cli ? { token: cli, source: 'cli' } : undefined
}
