import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { clone, parseNumstat } from './git.js'

describe('parseNumstat', () => {
  it('lit les ajouts, suppressions et fichiers binaires', () => {
    expect(parseNumstat('12\t3\tsrc/a.ts\n-\t-\timg.png\n')).toEqual([
      { path: 'src/a.ts', additions: 12, deletions: 3 },
      { path: 'img.png', additions: 0, deletions: 0 },
    ])
  })
})

describe('clone', () => {
  let root: string | undefined
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true })
  })

  it('extrait la branche par défaut du dépôt quand aucune n’est donnée', async () => {
    root = mkdtempSync(join(tmpdir(), 'kanbrigade-clone-'))
    const origin = join(root, 'origin')
    execFileSync('git', ['init', '-q', '-b', 'develop', origin])
    execFileSync('git', ['-C', origin, 'commit', '-q', '--allow-empty', '-m', 'init'], {
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@t',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@t',
      },
    })
    expect(await clone(origin, join(root, 'clone'))).toBe('develop')
  })
})
