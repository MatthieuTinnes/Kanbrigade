import { describe, expect, it } from 'vitest'
import { parseNumstat } from './git.js'

describe('parseNumstat', () => {
  it('lit les ajouts, suppressions et fichiers binaires', () => {
    expect(parseNumstat('12\t3\tsrc/a.ts\n-\t-\timg.png\n')).toEqual([
      { path: 'src/a.ts', additions: 12, deletions: 3 },
      { path: 'img.png', additions: 0, deletions: 0 },
    ])
  })
})
