import { describe, expect, it } from 'vitest'
import { dateTime, duration, plural, timeAgo, usd } from './format'

const now = Date.parse('2026-10-20T22:00:00Z')

describe('timeAgo', () => {
  it('arrondit aux minutes, heures et jours', () => {
    expect(timeAgo('2026-10-20T21:52:00Z', now)).toBe('il y a 8 min')
    expect(timeAgo('2026-10-20T19:00:00Z', now)).toBe('il y a 3 h')
    expect(timeAgo('2026-10-17T22:00:00Z', now)).toBe('il y a 3 j')
  })
})

describe('duration', () => {
  it('affiche minutes puis heures', () => {
    expect(duration('2026-10-20T21:54:00Z', undefined, now)).toBe('6 min')
    expect(duration('2026-10-20T20:48:00Z', '2026-10-20T22:00:00Z')).toBe('1 h 12')
    expect(duration(undefined)).toBe('—')
  })
})

describe('usd', () => {
  it('arrondit au centime', () => {
    expect(usd(0.25)).toBe('0,25 $')
    expect(usd(1234.5).replace(/\s/g, ' ')).toBe('1 234,50 $')
    expect(usd(0.001)).toBe('< 0,01 $')
    expect(usd(undefined)).toBe('—')
  })
})

describe('plural', () => {
  it('accorde le nom', () => {
    expect(plural(1, 'ticket')).toBe('1 ticket')
    expect(plural(3, 'ticket')).toBe('3 tickets')
  })
})

describe('dateTime', () => {
  it('affiche la date et l’heure', () => {
    expect(dateTime('2026-10-12T18:10:00')).toBe('12 oct. 2026 à 18:10')
  })
})
