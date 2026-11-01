import type {
  AgentRole,
  AgentRun,
  AgentRunStatus,
  Review,
  TicketForgeStatus,
} from '@kanbrigade/shared'
import { describe, expect, it } from 'vitest'
import { lifecycle, remarkLine } from './lifecycle'

const run = (role: AgentRole, status: AgentRunStatus, id = `${role}-${status}`) =>
  ({ id, role, status }) as AgentRun
const review = (runId: string, levels: Review['remarks'][number]['level'][]) =>
  ({ runId, remarks: levels.map((level) => ({ level, text: level })) }) as Review

describe('lifecycle', () => {
  it('propose l’étape suivante d’un ticket sans agent en cours', () => {
    expect(lifecycle({ status: 'backlog', runs: [] }).next).toEqual({
      kind: 'move',
      to: 'spec',
      label: 'startSpec',
    })
    expect(lifecycle({ status: 'ready', runs: [run('spec', 'succeeded')] })).toEqual({
      state: 'ready',
      next: { kind: 'move', to: 'dev', label: 'startDev' },
      stepRun: undefined,
    })
    expect(lifecycle({ status: 'done', runs: [] }).next).toBeUndefined()
  })

  it('valide une spec écrite, relance un agent en échec', () => {
    expect(lifecycle({ status: 'spec', runs: [run('spec', 'succeeded')] })).toMatchObject({
      state: 'specDone',
      next: { to: 'ready', label: 'approveSpec' },
      stepRun: 'succeeded',
    })
    expect(lifecycle({ status: 'dev', runs: [run('dev', 'interrupted')] })).toMatchObject({
      state: 'failed',
      next: { to: 'dev', label: 'restartDev' },
      stepRun: 'failed',
    })
    // The spec of a previous pass does not count in Dev.
    expect(lifecycle({ status: 'dev', runs: [run('spec', 'failed')] })).toMatchObject({
      state: 'devIdle',
      next: { to: 'dev', label: 'startDev' },
      stepRun: undefined,
    })
  })

  it('ouvre l’exécution en cours, ou sa question', () => {
    const active = run('spec', 'waiting_input')
    expect(lifecycle({ status: 'spec', runs: [active] })).toEqual({
      state: 'question',
      next: { kind: 'answer' },
      active,
      stepRun: 'question',
    })
    expect(lifecycle({ status: 'review', runs: [run('dev', 'queued')] })).toMatchObject({
      state: 'running',
      next: { kind: 'view' },
      stepRun: undefined,
    })
  })

  it('renvoie au dev une review bloquante ou une CI en échec, valide sinon', () => {
    const done = run('review', 'succeeded')
    const forge = (ci: TicketForgeStatus['ci']) => ({ state: 'open', ci }) as TicketForgeStatus
    expect(
      lifecycle({ status: 'review', runs: [done], review: review(done.id, ['bloquant']) }).next,
    ).toEqual({ kind: 'move', to: 'dev', label: 'sendBack', prefill: 'review' })
    expect(
      lifecycle({
        status: 'review',
        runs: [done],
        review: review(done.id, ['suggestion']),
        forge: forge('failure'),
      }),
    ).toMatchObject({ state: 'ciFailed', next: { to: 'dev', prefill: 'ci' } })
    expect(
      lifecycle({
        status: 'review',
        runs: [done],
        review: review(done.id, ['suggestion']),
        forge: forge('success'),
      }),
    ).toMatchObject({ state: 'reviewOk', next: { to: 'done', label: 'approve' } })
    // Back in Review after a rework, without automatic review: the old remarks are stale.
    expect(
      lifecycle({
        status: 'review',
        runs: [run('dev', 'succeeded'), done],
        review: review(done.id, ['bloquant']),
      }),
    ).toMatchObject({ state: 'reviewIdle', next: { to: 'review', label: 'startReview' } })
  })
})

describe('remarkLine', () => {
  it('cite le fichier quand la remarque en a un', () => {
    expect(remarkLine({ level: 'bloquant', file: 'a.ts', text: 'Typo' })).toBe('- a.ts : Typo')
    expect(remarkLine({ level: 'question', text: 'Pourquoi ?' })).toBe('- Pourquoi ?')
  })
})
