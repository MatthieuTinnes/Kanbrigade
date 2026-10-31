import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { afterAll, describe, expect, it } from 'vitest'
import { extractZip } from './chromium.js'

const dir = mkdtempSync(join(tmpdir(), 'kanbrigade-chromium-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('extractZip', () => {
  it('writes every file of the archive, in its folders', async () => {
    const big = 'x'.repeat(3 * 1024 * 1024)
    const zip = join(dir, 'shell.zip')
    writeFileSync(
      zip,
      zipSync({
        'chrome-headless-shell-linux64/': {},
        'chrome-headless-shell-linux64/chrome-headless-shell': strToU8(big),
        'chrome-headless-shell-linux64/locales/fr.pak': strToU8('bonjour'),
      }),
    )
    await extractZip(zip, join(dir, 'out'))
    const shell = join(dir, 'out', 'chrome-headless-shell-linux64')
    expect(readFileSync(join(shell, 'chrome-headless-shell'), 'utf8')).toBe(big)
    expect(readFileSync(join(shell, 'locales', 'fr.pak'), 'utf8')).toBe('bonjour')
  })

  it('refuses a path that leaves the folder', async () => {
    const zip = join(dir, 'evil.zip')
    writeFileSync(zip, zipSync({ '../evil.txt': strToU8('!') }))
    await expect(extractZip(zip, join(dir, 'evil'))).rejects.toThrow('Chemin interdit')
  })
})
