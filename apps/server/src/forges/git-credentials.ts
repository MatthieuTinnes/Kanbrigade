import type { Settings } from '@kanbrigade/shared'
import { gitlabInstance } from './gitlab-instance.js'

/** `GIT_CONFIG_*` entries already present at startup: ours come after. */
const INHERITED = Number(process.env.GIT_CONFIG_COUNT) || 0

/**
 * The server has no SSH key: git switches to HTTPS, including for the SSH URLs of
 * github.com and of the settings' GitLab instance, and asks `gh` or `glab` for the token.
 * Credential helpers already configured come first.
 */
export function gitCredentialConfig(gitlabUrl: string): [string, string][] {
  const gitlab = new URL(gitlabUrl)
  const gitlabBase = `${gitlab.href.replace(/\/+$/, '')}/`
  return [
    ['credential.https://github.com.helper', '!gh auth git-credential'],
    [`credential.${gitlab.origin}.helper`, '!glab auth git-credential'],
    ['url.https://github.com/.insteadOf', 'git@github.com:'],
    ['url.https://github.com/.insteadOf', 'ssh://git@github.com/'],
    [`url.${gitlabBase}.insteadOf`, `git@${gitlab.hostname}:`],
    [`url.${gitlabBase}.insteadOf`, `ssh://git@${gitlab.hostname}/`],
  ]
}

/**
 * Configures git through `GIT_CONFIG_*` in the server's environment rather than in
 * `~/.gitconfig`: the clone, the agents and the tmux sessions inherit it, and the GitLab host
 * follows the settings.
 */
export function applyGitCredentials(settings: Pick<Settings, 'gitlabUrl'>) {
  const entries = gitCredentialConfig(gitlabInstance(settings))
  entries.forEach(([key, value], i) => {
    process.env[`GIT_CONFIG_KEY_${INHERITED + i}`] = key
    process.env[`GIT_CONFIG_VALUE_${INHERITED + i}`] = value
  })
  process.env.GIT_CONFIG_COUNT = String(INHERITED + entries.length)
}

/** The server's `GIT_CONFIG_*` variables, to pass on where the environment is not inherited. */
export function gitConfigEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[0].startsWith('GIT_CONFIG_') && entry[1] !== undefined,
    ),
  )
}
