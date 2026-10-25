import type { DevApk, TicketForgeStatus } from '@kanbrigade/shared'
import { describe, expect, it } from 'vitest'
import { latestApk } from './apk'

const apk = (readyAt: string) => ({
  fileName: 'app-debug.apk',
  size: 1,
  sha: 'abc',
  downloadPath: `/api/apks/${readyAt}/app-debug.apk`,
  readyAt,
})
const forge = (state: TicketForgeStatus['state'], readyAt: string) =>
  ({ state, apk: apk(readyAt) }) as TicketForgeStatus
const dev = (readyAt: string): DevApk => ({ ...apk(readyAt), projectId: 'carnet', ticketId: 1 })

describe('latestApk', () => {
  it('prend le plus récent de la CI et de l’agent dev', () => {
    expect(latestApk(forge('open', '2026-10-25T10:00'), dev('2026-10-25T11:00'))).toEqual({
      apk: dev('2026-10-25T11:00'),
      source: 'dev',
    })
    expect(latestApk(forge('open', '2026-10-25T12:00'), dev('2026-10-25T11:00'))?.source).toBe('ci')
  })

  it('garde l’APK d’une PR fusionnée et celui d’un ticket terminé', () => {
    expect(latestApk(forge('merged', '2026-10-25T12:00'))?.source).toBe('ci')
    expect(latestApk(undefined, dev('2026-10-25T11:00'))?.source).toBe('dev')
    expect(latestApk(forge('closed', '2026-10-25T10:00'), dev('2026-10-25T11:00'))?.source).toBe(
      'dev',
    )
  })
})
