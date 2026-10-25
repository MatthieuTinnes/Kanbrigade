import { CommandError, exec, tryExec } from './exec.js'

/**
 * Les commandes git ne doivent jamais attendre une saisie (mot de passe, clé SSH…).
 * Environnement lu à chaque appel : PATH (`gh`, `glab`) et aides aux identifiants sont
 * complétés au démarrage du serveur.
 */
function gitEnv(): NodeJS.ProcessEnv {
  return { ...process.env, GIT_TERMINAL_PROMPT: '0' }
}

/** Pistes pour les échecs d'authentification les plus courants du clone. */
const CLONE_HINTS: [RegExp, string][] = [
  [
    /could not read Username|Authentication failed/i,
    'Connectez gh ou glab (Réglages › Forges et CI) pour cloner en HTTPS.',
  ],
  [
    /Host key verification failed|Permission denied \(publickey\)/i,
    'Le serveur n’a pas de clé SSH : utilisez l’URL HTTPS du dépôt, avec gh ou glab connecté.',
  ],
]

export function git(
  cwd: string,
  args: string[],
  timeoutMs?: number,
  okCodes?: number[],
): Promise<string> {
  return exec('git', args, { cwd, env: gitEnv(), timeoutMs, okCodes })
}

/** Clone `branch`, sinon la branche par défaut du dépôt ; renvoie la branche extraite. */
export async function clone(url: string, dir: string, branch?: string): Promise<string> {
  try {
    await exec('git', ['clone', ...(branch ? ['--branch', branch] : []), url, dir], {
      env: gitEnv(),
      timeoutMs: 15 * 60_000,
    })
  } catch (error) {
    const hint =
      error instanceof CommandError && CLONE_HINTS.find(([re]) => re.test(error.stderr))?.[1]
    throw hint ? new Error(`${(error as Error).message}\n${hint}`) : error
  }
  return (await git(dir, ['symbolic-ref', '--short', 'HEAD'])).trim()
}

export async function branchExists(repo: string, ref: string): Promise<boolean> {
  return (
    (await tryExec('git', ['rev-parse', '--verify', '--quiet', ref], { cwd: repo })) !== undefined
  )
}

export interface DiffFile {
  path: string
  additions: number
  deletions: number
}

/** Fichiers modifiés par rapport à `base`, d'après `git diff --numstat`. */
export function parseNumstat(output: string): DiffFile[] {
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [add, del, ...path] = line.split('\t')
      return {
        path: path.join('\t'),
        additions: add === '-' ? 0 : Number(add),
        deletions: del === '-' ? 0 : Number(del),
      }
    })
}
