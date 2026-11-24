import { describe, expect, it } from 'vitest'
import { splitDetails, threadTexts } from './thread-texts.js'

describe('thread texts', () => {
  it('follows the language', () => {
    expect(threadTexts('en').skillsInstalled('tdd')).toBe('Skills installed: tdd')
    expect(threadTexts('fr').skillsInstalled('tdd')).toBe('Skills installés : tdd')
  })

  it('reads back the details of an answer in either language', () => {
    for (const locale of ['fr', 'en'] as const) {
      const answer = threadTexts(locale).answerDetails('30 jours, 60 jours', 'révocable')
      expect(splitDetails(answer)).toEqual(['30 jours, 60 jours', 'révocable'])
    }
    expect(splitDetails('Rouge')).toEqual(['Rouge', undefined])
  })
})
