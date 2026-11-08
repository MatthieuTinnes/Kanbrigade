import { randomBytes } from 'node:crypto'
import { lstat, readdir, readlink, rename, rm, symlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

/*
 * Tool folders updated without touching the version in use: each install goes to its own
 * `<link>-<stamp>` folder next to `link`, then the `link` symlink is switched in one rename. A
 * process started from the previous folder (Gradle's JVM, the previews' Chromium) keeps it until
 * the next startup, which removes it (`pruneVersions`).
 */

function stamp(): string {
  return `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`
}

/** Path of a new folder for a version of `link`, next to it. */
export function versionedDir(link: string): string {
  return `${link}-${stamp()}`
}

/**
 * Points `link` at `target` (a folder next to it) in one rename. A real folder in place of the
 * link, installed by an older Kanbrigade, is moved aside: its processes keep running.
 */
export async function switchLink(link: string, target: string) {
  if (dirname(target) !== dirname(link)) throw new Error(`${target} n’est pas à côté de ${link}`)
  const temp = `${link}-link-${stamp()}`
  await symlink(basename(target), temp)
  const current = await lstat(link).catch(() => undefined)
  if (current && !current.isSymbolicLink()) await rename(link, `${link}-legacy-${stamp()}`)
  await rename(temp, link)
}

/** Removes the folders of the previous versions of `link`, all but the one it points to. */
export async function pruneVersions(link: string) {
  const name = basename(link)
  const current = await readlink(link).catch(() => undefined)
  for (const entry of await readdir(dirname(link)).catch(() => [])) {
    if (entry.startsWith(`${name}-`) && entry !== current) {
      await rm(join(dirname(link), entry), { recursive: true, force: true })
    }
  }
}
