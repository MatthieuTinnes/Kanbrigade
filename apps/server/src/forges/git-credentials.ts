import type { Settings } from '@kanbrigade/shared'
import { gitlabInstance } from './forge-service.js'

/** Entrées `GIT_CONFIG_*` déjà présentes au démarrage : les nôtres viennent après. */
const INHERITED = Number(process.env.GIT_CONFIG_COUNT) || 0

/**
 * Aides aux identifiants git : en HTTPS, git demande le jeton à `gh` pour github.com et à
 * `glab` pour l'instance GitLab des réglages. Les aides déjà configurées passent avant.
 */
export function gitCredentialConfig(gitlabUrl: string): [string, string][] {
  return [
    ['credential.https://github.com.helper', '!gh auth git-credential'],
    [`credential.${new URL(gitlabUrl).origin}.helper`, '!glab auth git-credential'],
  ]
}

/**
 * Configure les aides par `GIT_CONFIG_*` dans l'environnement du serveur plutôt que dans
 * `~/.gitconfig` : le clone, les agents et les sessions tmux en héritent, et l'hôte GitLab
 * suit les réglages.
 */
export function applyGitCredentials(settings: Pick<Settings, 'gitlabUrl'>) {
  const entries = gitCredentialConfig(gitlabInstance(settings))
  entries.forEach(([key, value], i) => {
    process.env[`GIT_CONFIG_KEY_${INHERITED + i}`] = key
    process.env[`GIT_CONFIG_VALUE_${INHERITED + i}`] = value
  })
  process.env.GIT_CONFIG_COUNT = String(INHERITED + entries.length)
}

/** Variables `GIT_CONFIG_*` du serveur, à transmettre là où l'environnement n'est pas hérité. */
export function gitConfigEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[0].startsWith('GIT_CONFIG_') && entry[1] !== undefined,
    ),
  )
}
