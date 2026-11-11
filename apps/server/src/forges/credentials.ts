import type { ForgeTokenStatus, Settings } from '@kanbrigade/shared'
import type { CliAccount } from '../accounts/accounts.js'
import { tryExec } from '../lib/exec.js'

export interface ForgeCredentials {
  token: string
  source: NonNullable<ForgeTokenStatus['source']>
}

const CLI_CACHE_MS = 5 * 60_000
const cliCache = new Map<string, { value: string | undefined; at: number }>()

/** Token already known to the account's `gh` or `glab` (the agents use them to open PRs). */
async function cliToken(
  command: string,
  args: string[],
  account: CliAccount,
): Promise<string | undefined> {
  const key = [account.env.HOME ?? '', command, ...args].join(' ')
  const cached = cliCache.get(key)
  if (cached && Date.now() - cached.at < CLI_CACHE_MS) return cached.value
  const value =
    (
      await tryExec(command, args, {
        timeoutMs: 10_000,
        env: { ...process.env, ...account.env },
      })
    )?.trim() || undefined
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

/** Token of the account's `gh` or `glab` alone, without the settings or the environment. */
export function forgeCliToken(forge: 'github' | 'gitlab', host: string, account: CliAccount) {
  return forge === 'github'
    ? cliToken('gh', ['auth', 'token'], account)
    : cliToken('glab', ['config', 'get', 'token', '--host', host], account)
}

/**
 * GitHub token: the user's settings, then the server's `GITHUB_TOKEN`/`GH_TOKEN` (the `default`
 * user only), then the account's `gh auth token`.
 */
export async function githubCredentials(
  settings: Pick<Settings, 'githubToken'>,
  account: CliAccount,
): Promise<ForgeCredentials | undefined> {
  if (settings.githubToken) return { token: settings.githubToken, source: 'settings' }
  const env = account.serverEnv && (process.env.GITHUB_TOKEN || process.env.GH_TOKEN)
  if (env) return { token: env, source: 'env' }
  const cli = await forgeCliToken('github', 'github.com', account)
  return cli ? { token: cli, source: 'cli' } : undefined
}

/**
 * GitLab token: the user's settings, then the server's `GITLAB_TOKEN` (the `default` user only),
 * then the account's `glab` configuration.
 */
export async function gitlabCredentials(
  settings: Pick<Settings, 'gitlabToken'>,
  host: string,
  account: CliAccount,
): Promise<ForgeCredentials | undefined> {
  if (settings.gitlabToken) return { token: settings.gitlabToken, source: 'settings' }
  if (account.serverEnv && process.env.GITLAB_TOKEN) {
    return { token: process.env.GITLAB_TOKEN, source: 'env' }
  }
  const cli = await forgeCliToken('gitlab', host, account)
  return cli ? { token: cli, source: 'cli' } : undefined
}
