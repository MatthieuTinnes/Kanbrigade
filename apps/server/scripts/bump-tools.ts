/**
 * Bumps the pinned versions of the tools Kanbrigade installs on demand to their latest upstream
 * releases, with their checksums:
 *
 * - `tools`: mise, gh, glab, Chromium and JDK 17, in `src/dev-tools/versions.json`;
 * - `harnesses`: the npm packages of each harness, in `src/harnesses/versions.json`.
 *
 * The Android command-line tools stay pinned by hand (`src/dev-tools/android-sdk.ts`).
 *
 *   pnpm tools:bump [--group tools|harnesses] [--dry-run] [--summary <file>]
 *
 * `--summary` writes the changes as a Markdown list, for the PR of the `Bump tools` workflow.
 * Any upstream failure fails the whole run: nothing is written.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { HarnessId } from '@kanbrigade/shared'
import { format, resolveConfig } from 'prettier'
import {
  HARNESS_SOURCES,
  TOOL_SOURCES,
  type HarnessVersion,
  type HarnessVersions,
  type ToolVersions,
} from './upstream.js'

const SRC = join(import.meta.dirname, '..', 'src')

const GROUPS = {
  tools: {
    file: join(SRC, 'dev-tools', 'versions.json'),
    async bump(current: ToolVersions): Promise<ToolVersions> {
      const next = { ...current }
      const bump = async <K extends keyof ToolVersions>(key: K) => {
        const source = TOOL_SOURCES[key] as (c: ToolVersions[K]) => Promise<ToolVersions[K]>
        next[key] = await source(current[key])
      }
      await settle(Object.keys(TOOL_SOURCES) as (keyof ToolVersions)[], bump)
      return next
    },
  },
  harnesses: {
    file: join(SRC, 'harnesses', 'versions.json'),
    async bump(current: HarnessVersions): Promise<HarnessVersions> {
      const next = { ...current }
      await settle(HarnessId.options, async (id) => {
        next[id] = await HARNESS_SOURCES[id]()
      })
      return next
    },
  },
}

type Group = keyof typeof GROUPS

/** Runs `job` for every key, then throws all the failures at once. */
async function settle<K extends string>(keys: readonly K[], job: (key: K) => Promise<void>) {
  const results = await Promise.allSettled(keys.map(job))
  const failures = results.flatMap((result, i) =>
    result.status === 'rejected' ? [`${keys[i]}: ${(result.reason as Error).message}`] : [],
  )
  if (failures.length) throw new Error(failures.join('\n'))
}

/** `2.1.0`, or for a harness `2.1.0 (pkg@1.0.0, …)`. */
function label(entry: object): string {
  if ('packages' in entry) {
    const { version, packages } = entry as HarnessVersion
    return `${version} (${packages.map((p) => `\`${p}\``).join(', ')})`
  }
  const { version, release } = entry as { version?: string; release?: string }
  return (version ?? release)!
}

async function main() {
  const { values } = parseArgs({
    options: {
      group: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      summary: { type: 'string' },
    },
  })
  if (values.group && !(values.group in GROUPS)) {
    throw new Error(`Unknown group ${values.group}: ${Object.keys(GROUPS).join(' or ')}`)
  }
  const groups = (values.group ? [values.group] : Object.keys(GROUPS)) as Group[]

  const changes: string[] = []
  for (const group of groups) {
    const { file, bump } = GROUPS[group]
    const current = JSON.parse(await readFile(file, 'utf8')) as Record<string, object>
    const next = (await bump(current as never)) as Record<string, object>
    const changed = Object.keys(next).filter(
      (key) => JSON.stringify(next[key]) !== JSON.stringify(current[key]),
    )
    for (const key of changed) {
      changes.push(`- **${key}**: ${label(current[key]!)} → ${label(next[key]!)}`)
    }
    if (changed.length && !values['dry-run']) {
      const options = await resolveConfig(file)
      await writeFile(file, await format(JSON.stringify(next), { ...options, filepath: file }))
    }
  }

  console.log(changes.length ? changes.join('\n') : 'Every tool is at its latest version.')
  if (values.summary) await writeFile(values.summary, changes.map((c) => `${c}\n`).join(''))
}

main().catch((error: unknown) => {
  console.error((error as Error).message)
  process.exitCode = 1
})
