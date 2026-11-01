import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { misePackageManager, parsePackageManager, readPackageManager } from './package-manager.js'

const root = mkdtempSync(join(tmpdir(), 'kanbrigade-package-manager-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let count = 0
function project(pkg: unknown): string {
  const dir = join(root, `repo-${count++}`)
  mkdirSync(dir, { recursive: true })
  if (pkg !== undefined) writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
  return dir
}

/** A fake mise whose `mise ls --current --json` prints `$FAKE_MISE_LS`. */
const bin = join(root, 'bin')
mkdirSync(bin)
writeFileSync(join(bin, 'mise'), '#!/bin/sh\necho "$FAKE_MISE_LS"\n')
chmodSync(join(bin, 'mise'), 0o755)

describe('parsePackageManager', () => {
  it('reads the tool and its version, without the hash', () => {
    expect(parsePackageManager('pnpm@10.19.0')).toEqual({ name: 'pnpm', version: '10.19.0' })
    expect(
      parsePackageManager('pnpm@10.19.0+sha512.c9fc7236e92adf5c8af42fd5bf1612df99c2ceb6'),
    ).toEqual({ name: 'pnpm', version: '10.19.0' })
    expect(parsePackageManager('yarn@4.5.1-rc.1')).toEqual({ name: 'yarn', version: '4.5.1-rc.1' })
  })

  it('ignores a missing or invalid value', () => {
    expect(parsePackageManager(undefined)).toBeUndefined()
    expect(parsePackageManager(42)).toBeUndefined()
    expect(parsePackageManager('pnpm')).toBeUndefined()
    expect(parsePackageManager('pnpm@latest')).toBeUndefined()
    expect(parsePackageManager('@10.0.0')).toBeUndefined()
  })
})

describe('readPackageManager', () => {
  it('reads the folder’s package.json', async () => {
    expect(await readPackageManager(project({ packageManager: 'bun@1.2.3' }))).toEqual({
      name: 'bun',
      version: '1.2.3',
    })
  })

  it('ignores a folder without package.json, invalid JSON or no packageManager', async () => {
    expect(await readPackageManager(project(undefined))).toBeUndefined()
    expect(await readPackageManager(project({ name: 'app' }))).toBeUndefined()
    expect(await readPackageManager(project(null))).toBeUndefined()
    const broken = project(undefined)
    writeFileSync(join(broken, 'package.json'), '{')
    expect(await readPackageManager(broken)).toBeUndefined()
  })
})

describe('misePackageManager', () => {
  const dir = project({ packageManager: 'pnpm@10.19.0+sha512.abc' })

  it('gives the version to mise when nothing sets it in the folder', async () => {
    expect(await misePackageManager(dir, { PATH: bin, FAKE_MISE_LS: '[]' })).toEqual({
      name: 'pnpm',
      version: '10.19.0',
    })
  })

  it('leaves a version set by the repository’s mise.toml', async () => {
    const current = JSON.stringify([{ version: '10.18.0', source: { type: 'mise.toml' } }])
    expect(await misePackageManager(dir, { PATH: bin, FAKE_MISE_LS: current })).toBeUndefined()
  })

  it('leaves a version set by the server’s environment', async () => {
    const env = { PATH: bin, FAKE_MISE_LS: '[]', MISE_PNPM_VERSION: '9.0.0' }
    expect(await misePackageManager(dir, env)).toBeUndefined()
  })

  it('ignores npm, and gives up when mise fails', async () => {
    const npm = project({ packageManager: 'npm@10.0.0' })
    expect(await misePackageManager(npm, { PATH: bin, FAKE_MISE_LS: '[]' })).toBeUndefined()
    expect(await misePackageManager(dir, { PATH: join(root, 'none') })).toBeUndefined()
  })
})
