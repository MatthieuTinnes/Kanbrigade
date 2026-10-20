import { exec, tryExec } from './exec.js'

/** Les commandes git ne doivent jamais attendre une saisie (mot de passe, clé SSH…). */
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' }

export function git(
  cwd: string,
  args: string[],
  timeoutMs?: number,
  okCodes?: number[],
): Promise<string> {
  return exec('git', args, { cwd, env, timeoutMs, okCodes })
}

export async function clone(url: string, dir: string, branch: string): Promise<void> {
  await exec('git', ['clone', '--branch', branch, url, dir], { env, timeoutMs: 15 * 60_000 })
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
