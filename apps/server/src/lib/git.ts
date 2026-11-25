import { CommandError, exec, tryExec } from './exec.js'

/**
 * Git commands must never wait for input (password, SSH key…).
 * Environment read on every call: PATH (`gh`, `glab`) and credential helpers are
 * completed at server startup.
 */
function gitEnv(env: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env }
}

/** Hints for the most common authentication failures of the clone. */
const CLONE_HINTS: [RegExp, string][] = [
  [
    /could not read Username|Authentication failed/i,
    'Connect gh or glab (Settings › Forges and CI) to clone over HTTPS.',
  ],
  [
    /Host key verification failed|Permission denied \(publickey\)/i,
    'The server has no SSH key: use the HTTPS URL of the repository, with gh or glab connected.',
  ],
]

/** `env`: the variables of the user the command runs for (their HOME, for the credentials). */
export function git(
  cwd: string,
  args: string[],
  timeoutMs?: number,
  okCodes?: number[],
  env?: Record<string, string>,
): Promise<string> {
  return exec('git', args, { cwd, env: gitEnv(env), timeoutMs, okCodes })
}

/** Clones `branch`, otherwise the repository's default branch; returns the checked-out branch. */
export async function clone(
  url: string,
  dir: string,
  branch?: string,
  env?: Record<string, string>,
): Promise<string> {
  try {
    // `--`: a URL starting with a dash would be read as an option (`--upload-pack=…`).
    await exec('git', ['clone', ...(branch ? ['--branch', branch] : []), '--', url, dir], {
      env: gitEnv(env),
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

/** Files changed relative to `base`, according to `git diff --numstat`. */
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
