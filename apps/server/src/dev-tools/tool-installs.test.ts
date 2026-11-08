import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyBaseLogger } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DevToolInstaller } from './installer.js'
import { ToolInstalls } from './tool-installs.js'

const log = { info() {}, error() {} } as unknown as FastifyBaseLogger

let root: string
let failure: Error | undefined
let systemVersion: string | undefined
let published: string[]
let pruned: number

function fakeInstaller(): DevToolInstaller {
  const binary = join(root, 'bin', 'fake')
  return {
    name: 'fake',
    version: '2.0.0',
    installedPath: binary,
    detect: async () => systemVersion,
    async install() {
      if (failure) throw failure
      await writeFile(binary, 'binary')
    },
    async uninstall() {
      await rm(binary, { force: true })
    },
    async prune() {
      pruned++
    },
  }
}

function tools() {
  return new ToolInstalls(
    root,
    { fake: fakeInstaller() },
    {
      label: 'fake tool',
      notInstalled: 'Pas installé par Kanbrigade',
      log,
      publish: (id) => published.push(`${id}:${installs.get(id).status}`),
    },
  )
}

let installs: ToolInstalls<'fake'>

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kanbrigade-tools-'))
  failure = undefined
  systemVersion = undefined
  published = []
  pruned = 0
  installs = tools()
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('ToolInstalls', () => {
  it('installs in the background, writes the version file and publishes each step', async () => {
    await installs.load()
    expect(installs.get('fake')).toEqual({
      status: 'absent',
      version: undefined,
      system: false,
      error: undefined,
      targetVersion: '2.0.0',
      sizeBytes: undefined,
    })
    expect(await installs.ensure('fake')).toBe(true)
    expect(published).toEqual(['fake:installing', 'fake:ready'])
    expect(installs.get('fake')).toMatchObject({
      status: 'ready',
      version: '2.0.0',
      system: false,
      // Measured with the installation.
      sizeBytes: 6,
    })
    expect(readFileSync(join(root, 'fake.version'), 'utf8')).toBe('2.0.0\n')

    // Read back at the next startup.
    const reloaded = tools()
    await reloaded.load()
    expect(reloaded.installed('fake')).toBe(true)
    expect(reloaded.get('fake').version).toBe('2.0.0')
    // The previous versions' folders are removed at each startup.
    expect(pruned).toBe(2)
  })

  it('keeps the previous version ready when an update fails, with the error', async () => {
    // Version 1.0.0, installed by an earlier Kanbrigade.
    await installs.load()
    await writeFile(join(root, 'bin', 'fake'), '')
    await writeFile(join(root, 'fake.version'), '1.0.0\n')
    const reloaded = tools()
    await reloaded.load()
    failure = new Error('HTTP 404')
    reloaded.install('fake')
    expect(await reloaded.ensure('fake')).toBe(true)
    expect(reloaded.get('fake')).toMatchObject({
      status: 'ready',
      version: '1.0.0',
      error: 'HTTP 404',
    })
  })

  it('keeps the error of a failed installation until the next one', async () => {
    await installs.load()
    failure = new Error('HTTP 404')
    expect(await installs.ensure('fake')).toBe(false)
    expect(installs.get('fake')).toMatchObject({ status: 'error', error: 'HTTP 404' })
    failure = undefined
    expect(await installs.ensure('fake')).toBe(true)
    expect(installs.get('fake').error).toBeUndefined()
  })

  it('uses a tool already on the server, which it does not remove', async () => {
    systemVersion = '1.5.0'
    await installs.load()
    expect(installs.get('fake')).toMatchObject({ status: 'ready', version: '1.5.0', system: true })
    expect(installs.system('fake')).toBe(true)
    await expect(installs.uninstall('fake')).rejects.toThrow('Pas installé par Kanbrigade')
  })

  it('refuses to uninstall during an installation, then removes the tool', async () => {
    await installs.load()
    installs.install('fake')
    await expect(installs.uninstall('fake')).rejects.toThrow('Installation en cours')
    await installs.ensure('fake')
    await installs.uninstall('fake')
    expect(installs.get('fake')).toMatchObject({ status: 'absent', sizeBytes: undefined })
    expect(existsSync(join(root, 'bin', 'fake'))).toBe(false)
    expect(existsSync(join(root, 'fake.version'))).toBe(false)
    expect(published.at(-1)).toBe('fake:absent')
  })
})
