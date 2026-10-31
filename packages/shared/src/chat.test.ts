import { describe, expect, it } from 'vitest'
import { mentionAt, mentionSegments, parseMentions } from './chat.js'

describe('mentionAt', () => {
  it('finds the mention being typed before the caret', () => {
    expect(mentionAt('Voir #1', 7)).toEqual({ kind: '#', query: '1', start: 5 })
    expect(mentionAt('@app', 4)).toEqual({ kind: '@', query: 'app', start: 0 })
    expect(mentionAt('ligne\n#', 7)).toEqual({ kind: '#', query: '', start: 6 })
  })

  it('ignores a sign inside a word and a finished mention', () => {
    expect(mentionAt('a@b', 3)).toBeUndefined()
    expect(mentionAt('#12 puis', 8)).toBeUndefined()
  })
})

describe('parseMentions', () => {
  it('reads the tickets and projects cited, each once', () => {
    expect(parseMentions('Comme #12 et #3, voir @app-mobile. Encore #12.')).toEqual({
      ticketIds: [12, 3],
      projectIds: ['app-mobile'],
    })
  })

  it('leaves e-mails, anchors and titles alone', () => {
    expect(parseMentions('moi@site.fr, page.html#intro, ## Titre, #abc')).toEqual({
      ticketIds: [],
      projectIds: [],
    })
  })
})

describe('mentionSegments', () => {
  it('cuts the message around its mentions', () => {
    expect(mentionSegments('Voir #12 avec @app.')).toEqual([
      { text: 'Voir ' },
      { text: '#12', ticketId: 12 },
      { text: ' avec ' },
      { text: '@app', projectId: 'app' },
      { text: '.' },
    ])
  })
})
