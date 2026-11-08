import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { diskUsage } from './disk-usage.js'

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-du-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('diskUsage', () => {
  it('sums the existing paths, through a symlink given as a path', async () => {
    mkdirSync(join(dir, 'tool-1'))
    writeFileSync(join(dir, 'tool-1', 'binary'), 'x'.repeat(1000))
    symlinkSync('tool-1', join(dir, 'tool'))
    writeFileSync(join(dir, 'data'), 'y'.repeat(500))
    const folder = await diskUsage(join(dir, 'tool-1'))
    expect(await diskUsage(join(dir, 'tool'))).toBe(folder)
    expect(await diskUsage(join(dir, 'tool'), join(dir, 'data'), join(dir, 'missing'))).toBe(
      folder! + 500,
    )
    expect(await diskUsage(join(dir, 'missing'))).toBeUndefined()
  })
})
