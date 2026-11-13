import { describe, expect, it } from 'vitest'
import {
  clock,
  dateTime,
  dayShort,
  duration,
  fileSize,
  percent,
  timeAgo,
  promptDetail,
  promptTokens,
  tokenCount,
  tokenDetails,
  tokens,
  usd,
} from './format'

const now = Date.parse('2026-10-20T22:00:00Z')
const nbsp = (s: string) => s.replace(/\s/g, ' ')

describe('timeAgo', () => {
  it('arrondit aux minutes, heures et jours', () => {
    expect(timeAgo('2026-10-20T21:52:00Z', now, 'fr')).toBe('il y a 8 min')
    expect(timeAgo('2026-10-20T19:00:00Z', now, 'fr')).toBe('il y a 3 h')
    expect(timeAgo('2026-10-17T22:00:00Z', now, 'fr')).toBe('il y a 3 j')
    expect(timeAgo('2026-10-20T21:59:30Z', now, 'fr')).toBe('à l’instant')
  })

  it('in English', () => {
    expect(timeAgo('2026-10-20T21:52:00Z', now, 'en')).toBe('8 min ago')
    expect(timeAgo('2026-10-20T19:00:00Z', now, 'en')).toBe('3 h ago')
    expect(timeAgo('2026-10-17T22:00:00Z', now, 'en')).toBe('3 d ago')
    expect(timeAgo('2026-10-20T21:59:30Z', now, 'en')).toBe('just now')
  })
})

describe('duration', () => {
  it('affiche minutes puis heures', () => {
    expect(duration('2026-10-20T21:54:00Z', undefined, now, 'fr')).toBe('6 min')
    expect(duration('2026-10-20T20:48:00Z', '2026-10-20T22:00:00Z', now, 'fr')).toBe('1 h 12')
    expect(duration('2026-10-20T20:00:00Z', '2026-10-20T22:00:00Z', now, 'en')).toBe('2 h')
    expect(duration('2026-10-17T18:00:00Z', '2026-10-20T22:30:00Z', now, 'fr')).toBe('3 j 4 h')
    expect(duration('2026-10-17T18:00:00Z', '2026-10-20T22:30:00Z', now, 'en')).toBe('3 d 4 h')
    expect(duration('2026-10-20T21:59:50Z', undefined, now, 'en')).toBe('< 1 min')
    expect(duration(undefined)).toBe('—')
  })
})

describe('clock', () => {
  const today = new Date('2026-10-20T20:00:00')

  it('shows the time today, then yesterday, then the date', () => {
    expect(clock('2026-10-20T18:10:00', today, 'fr')).toBe('18:10')
    expect(clock('2026-10-19T18:10:00', today, 'fr')).toBe('hier 18:10')
    expect(clock('2026-10-19T18:10:00', today, 'en')).toBe('yesterday 18:10')
    expect(clock('2026-10-12T18:10:00', today, 'fr')).toBe('12 oct. 18:10')
    expect(clock('2026-10-12T18:10:00', today, 'en')).toBe('Oct 12 18:10')
  })
})

describe('usd', () => {
  it('arrondit au centime', () => {
    expect(nbsp(usd(0.25, 'fr'))).toBe('0,25 $')
    expect(nbsp(usd(1234.5, 'fr'))).toBe('1 234,50 $')
    expect(nbsp(usd(0.001, 'fr'))).toBe('< 0,01 $')
    expect(usd(undefined)).toBe('—')
  })

  it('in English', () => {
    expect(usd(0.25, 'en')).toBe('$0.25')
    expect(usd(1234.5, 'en')).toBe('$1,234.50')
    expect(usd(0.001, 'en')).toBe('< $0.01')
  })
})

describe('tokens', () => {
  it('compacts the counts in k and M', () => {
    expect(tokenCount(950, 'en')).toBe('950')
    expect(tokenCount(12_345, 'en')).toBe('12.3k')
    expect(tokenCount(12_345, 'fr')).toBe('12,3k')
    expect(tokenCount(1_250_000, 'en')).toBe('1.3M')
    expect(tokens({ input: 12_345, output: 4_100 }, 'en')).toBe('12.3k ↓ / 4.1k ↑')
    expect(tokens(undefined)).toBe('—')
  })

  it('counts the cache in the prompt sent to the model', () => {
    const usage = { input: 1_400, output: 520_500, cacheRead: 80_300_000, cacheWrite: 1_800_000 }
    expect(promptTokens(usage)).toBe(82_101_400)
    expect(promptTokens({ input: 1_400, output: 10 })).toBe(1_400)
    expect(tokens(usage, 'en')).toBe('82.1M ↓ / 520.5k ↑')
    expect(promptDetail(usage, 'fr')).toBe(
      '1,4k hors cache · 80,3M lus en cache · 1,8M écrits en cache',
    )
    expect(promptDetail({ input: 1_400, output: 10, cacheRead: 5_000 }, 'en')).toBe(
      '1.4k uncached · 5k cache read · 0 cache written',
    )
    expect(promptDetail({ input: 1_400, output: 10 }, 'en')).toBe('')
  })

  it('details the known kinds only', () => {
    expect(tokenDetails({ input: 12_345, output: 4_100, cacheRead: 50_000 }, 'en')).toBe(
      'Input: 62,345\n· uncached: 12,345\n· cache read: 50,000\nOutput: 4,100',
    )
    expect(tokenDetails({ input: 12_345, output: 4_100, thought: 300 }, 'en')).toBe(
      'Input: 12,345\nOutput: 4,100\nThought: 300',
    )
    expect(tokenDetails(undefined)).toBe('')
  })
})

describe('fileSize', () => {
  it('in both languages', () => {
    expect(fileSize(2048, 'fr')).toBe('2 Ko')
    expect(fileSize(13_002_342, 'fr')).toBe('12,4 Mo')
    expect(fileSize(2048, 'en')).toBe('2 KB')
    expect(fileSize(13_002_342, 'en')).toBe('12.4 MB')
    expect(fileSize(3.14 * 1024 ** 3, 'fr')).toBe('3,1 Go')
    expect(fileSize(3.14 * 1024 ** 3, 'en')).toBe('3.1 GB')
  })
})

describe('dateTime', () => {
  it('affiche la date et l’heure', () => {
    expect(dateTime('2026-10-12T18:10:00', 'fr')).toBe('12 oct. 2026 à 18:10')
    expect(dateTime('2026-10-12T18:10:00', 'en')).toBe('Oct 12, 2026 at 18:10')
  })
})

describe('usage formats', () => {
  it('formats a share as a percentage, and nothing to share as a dash', () => {
    expect(percent(0.425, 'en')).toBe('43%')
    expect(percent(NaN, 'en')).toBe('—')
  })

  it('formats a day without the browser time zone shifting it', () => {
    expect(dayShort('2026-03-01', 'en')).toBe('Mar 1')
  })
})
