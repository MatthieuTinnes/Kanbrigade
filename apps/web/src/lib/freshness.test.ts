import { describe, expect, it } from 'vitest'
import { Freshness } from './freshness'

interface Item {
  id: string
  state: string
}

const key = (item: Item) => item.id

describe('Freshness', () => {
  it('accepts a response when no event changed the entry since its request', () => {
    const freshness = new Freshness()
    freshness.touch('a')
    const mark = freshness.mark()
    expect(freshness.accept('a', mark)).toBe(true)
  })

  it('refuses a response older than an event received during its request', () => {
    const freshness = new Freshness()
    const mark = freshness.mark()
    freshness.touch('a')
    expect(freshness.accept('a', mark)).toBe(false)
    expect(freshness.accept('b', mark)).toBe(true)
  })

  it('refuses the older of two responses that come back out of order', () => {
    const freshness = new Freshness()
    const first = freshness.mark()
    const second = freshness.mark()
    expect(freshness.accept('a', second)).toBe(true)
    expect(freshness.accept('a', first)).toBe(false)
  })

  it('applies a request response unless the entry changed meanwhile', async () => {
    const freshness = new Freshness()
    const applied: Item[] = []
    const stale = await freshness.request(
      async () => {
        freshness.touch('a')
        return { id: 'a', state: 'installing' }
      },
      key,
      (item) => applied.push(item),
    )
    expect(stale.state).toBe('installing')
    expect(applied).toEqual([])

    await freshness.request(
      async () => ({ id: 'a', state: 'installed' }),
      key,
      (item) => applied.push(item),
    )
    expect(applied).toEqual([{ id: 'a', state: 'installed' }])
  })

  describe('merge', () => {
    it('follows the list for the entries no event changed, removals included', () => {
      const freshness = new Freshness()
      const current = [
        { id: 'a', state: 'old' },
        { id: 'gone', state: 'old' },
      ]
      const mark = freshness.mark()
      const merged = freshness.merge(
        current,
        [
          { id: 'a', state: 'new' },
          { id: 'b', state: 'new' },
        ],
        key,
        mark,
      )
      expect(merged).toEqual([
        { id: 'a', state: 'new' },
        { id: 'b', state: 'new' },
      ])
    })

    it('keeps the state an event brought while the list was in flight', () => {
      const freshness = new Freshness()
      const mark = freshness.mark()
      // Events received before the list: a change, an addition and a removal.
      freshness.touch('a')
      freshness.touch('added')
      freshness.touch('removed')
      const current = [
        { id: 'a', state: 'error' },
        { id: 'added', state: 'cloning' },
      ]
      const merged = freshness.merge(
        current,
        [
          { id: 'a', state: 'cloning' },
          { id: 'removed', state: 'ready' },
        ],
        key,
        mark,
      )
      expect(merged).toEqual([
        { id: 'a', state: 'error' },
        { id: 'added', state: 'cloning' },
      ])
    })

    it('lets an older list change nothing once a newer one is applied', () => {
      const freshness = new Freshness()
      const older = freshness.mark()
      const newer = freshness.mark()
      let items: Item[] = [{ id: 'a', state: 'old' }]
      items = freshness.merge(items, [{ id: 'b', state: 'new' }], key, newer)
      items = freshness.merge(items, [{ id: 'a', state: 'old' }], key, older)
      expect(items).toEqual([{ id: 'b', state: 'new' }])
    })
  })
})
