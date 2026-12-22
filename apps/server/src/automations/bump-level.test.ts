import { describe, expect, it } from 'vitest'
import { bumpLevel } from './bump-level.js'

describe('bumpLevel', () => {
  it.each([
    ['Bump lodash from 4.17.20 to 4.17.21', '', 'patch'],
    ['chore(deps): bump vue from 3.5.1 to 3.6.0', '', 'minor'],
    ['Bump zod from 3.25.0 to 4.0.0.', '', 'major'],
    // In 0.x, a minor bump breaks like a major.
    ['Bump tiny from 0.3.1 to 0.4.0', '', 'major'],
    ['Bump tiny from 0.3.1 to 0.3.2', '', 'patch'],
    ['Bump actions/checkout from v4 to v5', '', 'major'],
  ])('%s', (title, body, level) => {
    expect(bumpLevel(title, body)).toBe(level)
  })

  it('keeps the strongest bump of a Dependabot group', () => {
    const body = [
      'Bumps the npm group with 3 updates:',
      'Updates `vite` from 6.1.0 to 6.1.1',
      'Updates `vitest` from 3.0.1 to 3.2.0',
      'Updates `eslint` from 9.1.0 to 10.0.0',
    ].join('\n')
    expect(bumpLevel('Bump the npm group across 1 directory with 3 updates', body)).toBe('major')
    expect(bumpLevel('Bump the npm group', body.split('\n').slice(0, 3).join('\n'))).toBe('minor')
  })

  it('reads the table of Renovate', () => {
    const body = '| Package | Change |\n|---|---|\n| [axios](https://x) | `1.7.2` -> `1.7.4` |'
    expect(bumpLevel('Update dependency axios to v1.7.4', body)).toBe('patch')
  })

  it('takes nothing readable for a major', () => {
    expect(bumpLevel('Update all dependencies', 'Lock file maintenance')).toBe('major')
  })
})
