import { PullRequestTrigger } from '@kanbrigade/shared'
import { describe, expect, it } from 'vitest'
import { MemoryForge, type MemoryPull } from '../forges/memory-forge.js'
import { matchesAccount, matchesBranch, matchesKeywords, matchesPullRequest } from './matching.js'

const forge = new MemoryForge()

const matches = (pull: Partial<MemoryPull>, filters: object, hasTicket = false) =>
  matchesPullRequest(
    forge.setPull({ number: 1, author: 'Alice', files: ['src/a.ts'], ...pull }),
    PullRequestTrigger.parse({ type: 'pullRequest', ...filters }),
    { defaultBranch: 'main', hasTicket },
    () => forge.changedFiles(1),
  )

it('compares the accounts whatever their case', () => {
  expect(matchesAccount('Alice', ['alice'])).toBe(true)
  expect(matchesAccount('Renovate[bot]', ['alice', 'renovate[bot]'])).toBe(true)
  expect(matchesAccount('alice', ['renovate[bot]'])).toBe(false)
})

it('reads a branch pattern, whose star spans the slashes', () => {
  expect(matchesBranch('renovate/npm/vue-3.x', 'renovate/*')).toBe(true)
  expect(matchesBranch('my-renovate/vue', 'renovate/*')).toBe(false)
  expect(matchesBranch('releaseX1', 'release.1')).toBe(false)
})

it('looks for whole words and phrases, whatever their case', () => {
  const text = 'Go 1.30 est sorti\nUne mise à  jour de C++ et de l’été.'
  const matches = (keywords: string[], excludeKeywords: string[] = []) =>
    matchesKeywords(text, { keywords, excludeKeywords })
  expect(matches([])).toBe(true)
  expect(matches(['go'])).toBe(true)
  expect(matches(['sort', 'jou'])).toBe(false)
  expect(matches(['rust', 'Mise à jour'])).toBe(true)
  expect(matches(['c++'])).toBe(true)
  expect(matches(['ÉTÉ'])).toBe(true)
  expect(matches(['go'], ['c++'])).toBe(false)
  expect(matches([], ['rust'])).toBe(true)
})

describe('matchesPullRequest', () => {
  it('leaves the pull requests of the board to the board', async () => {
    expect(await matches({}, {}, true)).toBe(false)
    expect(await matches({}, { ticketPrs: true }, true)).toBe(true)
  })

  it('keeps those into the main branch, unless told otherwise', async () => {
    expect(await matches({ baseBranch: 'v1' }, {})).toBe(false)
    expect(await matches({ baseBranch: 'v1' }, { branches: ['v*'] })).toBe(true)
    expect(await matches({ baseBranch: 'v1' }, { branches: [] })).toBe(true)
    forge.setPull({ number: 1, baseBranch: 'main' })
  })

  it('needs every filter filled in', async () => {
    const filters = { authors: ['alice'], labels: ['Ready', 'Go'], files: ['src/**'] }
    expect(await matches({ labels: ['go'] }, filters)).toBe(true)
    expect(await matches({ labels: [] }, filters)).toBe(false)
    expect(await matches({ labels: ['go'], files: ['docs/a.md'] }, filters)).toBe(false)
    expect(await matches({}, { excludeAuthors: ['alice'] })).toBe(false)
  })

  it('includes or leaves out the source branches', async () => {
    const pull = { headBranch: 'renovate/vue' }
    expect(await matches(pull, { sourceBranches: ['feat/*', 'renovate/*'] })).toBe(true)
    expect(await matches(pull, { sourceBranches: ['feat/*'] })).toBe(false)
    expect(await matches(pull, { excludeSourceBranches: ['renovate/*'] })).toBe(false)
  })

  it('reads the level whoever opened the pull request; unreadable, it is major', async () => {
    const body = '| vue | `3.5.0` -> `3.5.1` |'
    expect(await matches({ body }, { levels: ['patch'] })).toBe(true)
    expect(await matches({ body }, { levels: ['minor', 'major'] })).toBe(false)
    expect(await matches({ body: '' }, { levels: ['patch', 'minor'] })).toBe(false)
    expect(await matches({ body: '' }, { levels: ['major'] })).toBe(true)
  })
})
