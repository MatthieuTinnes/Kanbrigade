import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_USER_ID, type Settings } from '@kanbrigade/shared'
import type { Config } from '../config.js'
import { gitCredentialEnv } from '../forges/git-credentials.js'
import { userDir } from '../lib/user-dirs.js'

/**
 * Variables of the server's environment that hold accounts (forge tokens, provider keys): the
 * operator's, which only the `default` user's processes inherit. Emptied for the others, which
 * the tools read as unset.
 */
const SERVER_CREDENTIALS = [
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'GITLAB_TOKEN',
  'ANTHROPIC_API_KEY',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'OPENAI_API_KEY',
  'CODEX_API_KEY',
  'COPILOT_GITHUB_TOKEN',
]

/** Config folders the server's environment may move out of HOME: moved into the user's HOME. */
const HOME_FOLDERS: Record<string, string> = {
  CLAUDE_CONFIG_DIR: '.claude',
  CODEX_HOME: '.codex',
  GH_CONFIG_DIR: join('.config', 'gh'),
  GLAB_CONFIG_DIR: join('.config', 'glab-cli'),
}

/** Who a CLI token lookup (`gh auth token`, `glab config get token`) is made for. */
export interface CliAccount {
  /** Variables of the user's processes (`Accounts.env`). */
  env: Record<string, string>
  /** May fall back on the server's `GITHUB_TOKEN`/`GITLAB_TOKEN`: the `default` user only. */
  serverEnv: boolean
}

/** The server's own accounts: its environment and HOME. */
export const SERVER_ACCOUNT: CliAccount = { env: {}, serverEnv: true }

/**
 * Each user's accounts on the harnesses and the forges. They live in the user's HOME
 * (`~/.claude`, `~/.codex`, `~/.config/gh`…): `DATA_DIR/users/<user>/home`, while the `default`
 * user keeps the server's, with the logins made before the multi-user mode. Every process run
 * for a user (agents, chat, logins, harness checks, clones and fetches, previews) gets
 * `env(user)`: their HOME and XDG folders, and git's credential helpers for their GitLab.
 *
 * The processes still run as the server's system user: this keeps the accounts apart, it does
 * not isolate a user's agents from the files of another.
 */
export class Accounts {
  readonly #created = new Set<string>()

  constructor(
    private readonly config: Pick<Config, 'dataDir'>,
    private readonly settings: { forUser(userId: string): Pick<Settings, 'gitlabUrl'> },
  ) {}

  home(userId: string): string {
    return userId === DEFAULT_USER_ID ? homedir() : join(userDir(this.config, userId), 'home')
  }

  /** Variables that give a user's processes their accounts, over the server's environment. */
  env(userId: string): Record<string, string> {
    const credentials = gitCredentialEnv(this.settings.forUser(userId))
    if (userId === DEFAULT_USER_ID) return credentials
    const home = this.home(userId)
    if (!this.#created.has(home)) {
      mkdirSync(home, { recursive: true })
      this.#created.add(home)
    }
    return {
      HOME: home,
      XDG_CONFIG_HOME: join(home, '.config'),
      XDG_DATA_HOME: join(home, '.local', 'share'),
      XDG_STATE_HOME: join(home, '.local', 'state'),
      XDG_CACHE_HOME: join(home, '.cache'),
      ...Object.fromEntries(
        Object.entries(HOME_FOLDERS)
          .filter(([name]) => process.env[name])
          .map(([name, folder]) => [name, join(home, folder)]),
      ),
      ...Object.fromEntries(
        SERVER_CREDENTIALS.filter((name) => process.env[name]).map((name) => [name, '']),
      ),
      // Gradle's cache (1 to 2 GB) stays shared.
      GRADLE_USER_HOME: process.env.GRADLE_USER_HOME ?? join(homedir(), '.gradle'),
      ...credentials,
    }
  }

  cli(userId: string): CliAccount {
    return { env: this.env(userId), serverEnv: userId === DEFAULT_USER_ID }
  }
}
