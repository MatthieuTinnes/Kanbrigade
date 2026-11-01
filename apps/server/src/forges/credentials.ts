import type { ForgeTokenStatus, Settings } from '@kanbrigade/shared'
import { tryExec } from '../lib/exec.js'

export interface ForgeCredentials {
  token: string
  source: NonNullable<ForgeTokenStatus['source']>
}

const CLI_CACHE_MS = 5 * 60_000
const cliCache = new Map<string, { value: string | undefined; at: number }>()

/** Token already known to `gh` or `glab` (the agents use them to open PRs). */
async function cliToken(command: string, args: string[]): Promise<string | undefined> {
  const key = [command, ...args].join(' ')
  const cached = cliCache.get(key)
  if (cached && Date.now() - cached.at < CLI_CACHE_MS) return cached.value
  const value = (await tryExec(command, args, { timeoutMs: 10_000 }))?.trim() || undefined
  cliCache.set(key, { value, at: Date.now() })
  return value
}

/** Forgets the tokens read from `gh`/`glab`: after a login from the UI. */
export function forgetCliTokens() {
  cliCache.clear()
}

/** Is the forge's CLI installed on the server? */
export async function cliInstalled(command: 'gh' | 'glab'): Promise<boolean> {
  return (await tryExec(command, ['--version'], { timeoutMs: 10_000 })) !== undefined
}

/** Token of `gh` or `glab` alone, without the settings or the environment. */
export function forgeCliToken(forge: 'github' | 'gitlab', host: string) {
  return forge === 'github'
    ? cliToken('gh', ['auth', 'token'])
    : cliToken('glab', ['config', 'get', 'token', '--host', host])
}

/** GitHub token: settings, then `GITHUB_TOKEN`/`GH_TOKEN`, then `gh auth token`. */
export async function githubCredentials(
  settings: Pick<Settings, 'githubToken'>,
): Promise<ForgeCredentials | undefined> {
  if (settings.githubToken) return { token: settings.githubToken, source: 'settings' }
  const env = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
  if (env) return { token: env, source: 'env' }
  const cli = await forgeCliToken('github', 'github.com')
  return cli ? { token: cli, source: 'cli' } : undefined
}

/** GitLab token: settings, then `GITLAB_TOKEN`, then the `glab` configuration. */
export async function gitlabCredentials(
  settings: Pick<Settings, 'gitlabToken'>,
  host: string,
): Promise<ForgeCredentials | undefined> {
  if (settings.gitlabToken) return { token: settings.gitlabToken, source: 'settings' }
  if (process.env.GITLAB_TOKEN) return { token: process.env.GITLAB_TOKEN, source: 'env' }
  const cli = await forgeCliToken('gitlab', host)
  return cli ? { token: cli, source: 'cli' } : undefined
}
