import { describe, expect, it } from 'vitest'
import { isOwnComment, published, reviewBody, ticketBody } from './forge-texts.js'
import { calls } from './triggers/comment.js'

const review = {
  summary: 'Solid change.',
  remarks: [
    { level: 'suggestion' as const, text: 'Rename it.' },
    { level: 'bloquant' as const, file: 'src/a.ts', text: 'Off by one.' },
  ],
}

describe('reviewBody', () => {
  it('groups the remarks by level, the blocking ones first, and is signed', () => {
    const body = reviewBody(review, undefined, 'Review', 'fr')
    expect(body).toContain('1 remarque bloquante.')
    expect(body.indexOf('### Bloquant')).toBeLessThan(body.indexOf('### Suggestions'))
    expect(body).toContain('- `src/a.ts` — Off by one.')
    expect(body).toMatch(/_Publié par Kanbrigade \(profil Review\)\._$/)
  })

  it('says which commit it is about when others came since', () => {
    expect(reviewBody(review, 'abcdef123456', 'Review', 'en')).toContain('about commit abcdef1,')
  })
})

describe('own comments', () => {
  it('are told by their marker, not when someone quotes them', () => {
    const own = published('Done.', 'Dev', 'en')
    expect(isOwnComment(own)).toBe(true)
    const quoted = own.replaceAll(/^/gm, '> ')
    expect(isOwnComment(`${quoted}\n\n/kanbrigade again`)).toBe(false)
  })

  it('keep their marker, and the limit of the forge, however long the text', () => {
    const long = published('```\n'.padEnd(200_000, 'x'), 'Dev', 'en')
    expect(isOwnComment(long)).toBe(true)
    expect(long.length).toBeLessThan(65_536)
  })
})

it('hears its call word on its own only, outside the quotes and the code', () => {
  const word = '/kanbrigade'
  expect(calls('/kanbrigade fix it', word)).toBe(true)
  expect(calls('Please, /Kanbrigade: fix it', word)).toBe(true)
  expect(calls('/kanbrigades', word)).toBe(false)
  expect(calls('see docs/kanbrigade', word)).toBe(false)
  expect(calls('> /kanbrigade fix it\n\nNo.', word)).toBe(false)
  expect(calls('```\n/kanbrigade fix it\n```', word)).toBe(false)
  expect(calls('@robot (please)', '@robot')).toBe(true)
})

it('ends the body of a ticket with its source', () => {
  expect(ticketBody('Fix it.', 'https://x/1', 'fr')).toBe('Fix it.\n\nSource : https://x/1')
  expect(ticketBody('Audit.', undefined, 'fr')).toBe('Audit.')
})
