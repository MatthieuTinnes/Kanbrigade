import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pruneVersions, switchLink, versionedDir } from './versioned-dir.js'

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kanbrigade-versions-'))
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

function version(link: string, content: string): string {
  const dir = versionedDir(link)
  mkdirSync(dir)
  writeFileSync(join(dir, 'tool'), content)
  return dir
}

describe('switchLink', () => {
  it('switches the link to each new version and prunes the older ones', async () => {
    const link = join(root, 'chromium')
    await switchLink(link, version(link, 'v1'))
    expect(readFileSync(join(link, 'tool'), 'utf8')).toBe('v1')

    const v2 = version(link, 'v2')
    await switchLink(link, v2)
    expect(readFileSync(join(link, 'tool'), 'utf8')).toBe('v2')
    // The previous version stays until the next startup.
    expect(readdirSync(root)).toHaveLength(3)

    writeFileSync(join(root, 'chromium.version'), 'v2\n')
    await pruneVersions(link)
    expect(readdirSync(root).sort()).toEqual(
      ['chromium', 'chromium.version', v2.slice(root.length + 1)].sort(),
    )
  })

  it('moves aside a real folder installed by an older Kanbrigade', async () => {
    const link = join(root, 'jdk')
    mkdirSync(link)
    writeFileSync(join(link, 'tool'), 'legacy')
    await switchLink(link, version(link, 'v2'))
    expect(readFileSync(join(link, 'tool'), 'utf8')).toBe('v2')
    const legacy = readdirSync(root).find((entry) => entry.startsWith('jdk-legacy-'))!
    expect(readFileSync(join(root, legacy, 'tool'), 'utf8')).toBe('legacy')
    await pruneVersions(link)
    expect(readdirSync(root)).toHaveLength(2)
  })

  it('refuses a target outside the link’s folder', async () => {
    const link = join(root, 'latest')
    await expect(switchLink(link, join(root, 'other', 'latest-1'))).rejects.toThrow()
  })
})
