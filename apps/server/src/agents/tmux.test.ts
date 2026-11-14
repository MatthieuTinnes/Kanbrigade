import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { shellEnv, TmuxSessions } from './tmux.js'

const hasTmux = (() => {
  try {
    execFileSync('tmux', ['-V'])
    return true
  } catch {
    return false
  }
})()

describe('shellEnv', () => {
  it('quotes the values for sh and leaves out the names it cannot take', () => {
    const file = shellEnv({ A: "it's", B: 'x\ny', 'not-a-name': '1' })
    expect(file).toBe("A='it'\\''s'\nB='x\ny'\n")
    expect(
      execFileSync('sh', ['-c', `set -a; ${file} printf '%s|%s' "$A" "$B"`], {
        env: {},
      }).toString(),
    ).toBe("it's|x\ny")
  })
})

describe.runIf(hasTmux)('TmuxSessions', () => {
  const out = mkdtempSync(join(tmpdir(), 'kanbrigade-tmux-test-'))
  const tmux = new TmuxSessions()
  const name = `kb-test-${process.pid}`

  afterAll(async () => {
    await tmux.kill(name)
    rmSync(out, { recursive: true, force: true })
  })

  it('hands the environment and the files over without the command line, then cleans up', async () => {
    const dir = await TmuxSessions.privateDir()
    const result = join(out, 'result')
    await tmux.start({
      name,
      cwd: out,
      env: { KANBRIGADE_SECRET: 's3cret' },
      dir,
      files: { [join(dir, 'config.json')]: '{"token":"t"}' },
      command: [
        'sh',
        '-c',
        `printf '%s|%s|%s' "$KANBRIGADE_SECRET" "$(cat "$1")" "$(ls "$2")" > "$3"`,
        'probe',
        join(dir, 'config.json'),
        dir,
        result,
      ],
    })
    for (let i = 0; i < 100 && (await tmux.has(name)); i++) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    // The env file was gone before the command ran; the folder goes with the session.
    expect(readFileSync(result, 'utf8')).toBe('s3cret|{"token":"t"}|config.json')
    expect(existsSync(dir)).toBe(false)
  })
})
