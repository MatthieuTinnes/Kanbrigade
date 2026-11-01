import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tryExec } from '../lib/exec.js'

/** Package managers that mise installs from a `MISE_<TOOL>_VERSION` variable alone. */
const MISE_MANAGERS = ['pnpm', 'yarn', 'bun']

/** The `packageManager` field of a package.json: `pnpm@10.19.0+sha512…` is pnpm 10.19.0. */
export interface PackageManager {
  name: string
  version: string
}

export function parsePackageManager(value: unknown): PackageManager | undefined {
  if (typeof value !== 'string') return undefined
  const match = /^([a-z][a-z0-9-]*)@(\d[^+\s]*)(\+\S*)?$/.exec(value.trim())
  return match ? { name: match[1]!, version: match[2]! } : undefined
}

/** `packageManager` of the folder's package.json, if it has a valid one. */
export async function readPackageManager(dir: string): Promise<PackageManager | undefined> {
  try {
    const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as unknown
    return parsePackageManager((pkg as { packageManager?: unknown } | null)?.packageManager)
  } catch {
    return undefined
  }
}

/** The mise variable that sets the package manager's version (`MISE_PNPM_VERSION`). */
export function packageManagerVariable({ name }: PackageManager): string {
  return `MISE_${name.toUpperCase().replaceAll('-', '_')}_VERSION`
}

/**
 * The package manager to give mise in `dir`: the `packageManager` of its package.json, when
 * mise installs it and nothing sets its version yet. `MISE_<TOOL>_VERSION` wins over the
 * repository's `mise.toml` and `.tool-versions`, so it is only used when mise finds no version
 * for the tool in the folder. `env`: the environment mise runs with (PATH, `MISE_*`).
 */
export async function misePackageManager(
  dir: string,
  env: NodeJS.ProcessEnv,
): Promise<PackageManager | undefined> {
  const manager = await readPackageManager(dir)
  if (!manager || !MISE_MANAGERS.includes(manager.name)) return undefined
  if (env[packageManagerVariable(manager)] !== undefined) return undefined
  const current = await tryExec('mise', ['ls', '--current', '--json', manager.name], {
    cwd: dir,
    env,
    timeoutMs: 30_000,
  })
  if (current === undefined) return undefined
  try {
    return (JSON.parse(current) as unknown[]).length ? undefined : manager
  } catch {
    return undefined
  }
}
