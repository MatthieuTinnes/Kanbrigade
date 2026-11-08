import {
  DEFAULT_WORKFLOW,
  templateWorkflow,
  type AgentRole,
  type AgentRun,
  type AgentRunStatus,
  type Review,
  type TicketForgeStatus,
} from '@kanbrigade/shared'
import { describe, expect, it } from 'vitest'
import { lifecycle, remarkLine, type LifecycleInput } from './lifecycle'

const run = (role: AgentRole, status: AgentRunStatus, id = `${role}-${status}`) =>
  ({ id, role, status }) as AgentRun
const review = (runId: string, levels: Review['remarks'][number]['level'][]) =>
  ({ runId, remarks: levels.map((level) => ({ level, text: level })) }) as Review
const of = (input: Omit<LifecycleInput, 'workflow'>) =>
  lifecycle({ workflow: DEFAULT_WORKFLOW, ...input })

describe('lifecycle', () => {
  it('propose l’étape suivante d’un ticket sans agent en cours', () => {
    expect(of({ status: 'backlog', runs: [] }).next).toEqual({
      kind: 'move',
      to: 'spec',
      label: 'start',
    })
    expect(of({ status: 'ready', runs: [run('spec', 'succeeded')] })).toEqual({
      state: 'waiting',
      next: { kind: 'move', to: 'dev', label: 'start' },
      stepRun: undefined,
    })
    expect(of({ status: 'done', runs: [] })).toMatchObject({ state: 'done', next: undefined })
    // A column that left the workflow: the ticket shows in the entry column.
    expect(of({ status: 'gone', runs: [] }).next).toMatchObject({ to: 'spec' })
  })

  it('valide le travail d’un agent, relance un agent en échec', () => {
    expect(of({ status: 'spec', runs: [run('spec', 'succeeded')] })).toMatchObject({
      state: 'agentDone',
      next: { to: 'ready', label: 'approve' },
      stepRun: 'succeeded',
    })
    expect(of({ status: 'dev', runs: [run('dev', 'interrupted')] })).toMatchObject({
      state: 'failed',
      next: { to: 'dev', label: 'restart' },
      stepRun: 'failed',
    })
    // The spec of a previous pass does not count in Dev.
    expect(of({ status: 'dev', runs: [run('spec', 'failed')] })).toMatchObject({
      state: 'idle',
      next: { to: 'dev', label: 'start' },
      stepRun: undefined,
    })
  })

  it('ouvre l’exécution en cours, ou sa question', () => {
    const active = run('spec', 'waiting_input')
    expect(of({ status: 'spec', runs: [active] })).toEqual({
      state: 'question',
      next: { kind: 'answer' },
      active,
      stepRun: 'question',
    })
    expect(of({ status: 'review', runs: [run('dev', 'queued')] })).toMatchObject({
      state: 'running',
      next: { kind: 'view' },
      stepRun: undefined,
    })
  })

  it('renvoie une review bloquante ou une CI en échec à la colonne prévue, valide sinon', () => {
    const done = run('review', 'succeeded')
    const forge = (ci: TicketForgeStatus['ci']) => ({ state: 'open', ci }) as TicketForgeStatus
    expect(
      of({ status: 'review', runs: [done], review: review(done.id, ['bloquant']) }).next,
    ).toEqual({ kind: 'move', to: 'dev', label: 'sendBack', prefill: 'review' })
    expect(
      of({
        status: 'review',
        runs: [done],
        review: review(done.id, ['suggestion']),
        forge: forge('failure'),
      }),
    ).toMatchObject({ state: 'ciFailed', next: { to: 'dev', prefill: 'ci' } })
    expect(
      of({
        status: 'review',
        runs: [done],
        review: review(done.id, ['suggestion']),
        forge: forge('success'),
      }),
    ).toMatchObject({ state: 'agentDone', next: { to: 'done', label: 'approve' } })
    // Back in Review after a rework, without automatic review: the old remarks are stale.
    expect(
      of({
        status: 'review',
        runs: [run('dev', 'succeeded'), done],
        review: review(done.id, ['bloquant']),
      }),
    ).toMatchObject({ state: 'idle', next: { to: 'review', label: 'start' } })
  })

  it('suit les colonnes et les renvois d’un workflow personnalisé', () => {
    const workflow = templateWorkflow('audit')
    const audit = run('security-audit', 'succeeded')
    expect(
      lifecycle({ workflow, status: 'review', runs: [run('review', 'succeeded')] }).next,
    ).toEqual({ kind: 'move', to: 'security', label: 'approve' })
    expect(
      lifecycle({
        workflow,
        status: 'security',
        runs: [audit],
        review: review(audit.id, ['bloquant']),
      }).next,
    ).toEqual({ kind: 'move', to: 'dev', label: 'sendBack', prefill: 'review' })
    // A column without agent before another one without agent.
    expect(
      lifecycle({ workflow: templateWorkflow('manual'), status: 'backlog', runs: [] }).next,
    ).toEqual({ kind: 'move', to: 'in-progress', label: 'moveNext' })
  })
})

describe('remarkLine', () => {
  it('cite le fichier quand la remarque en a un', () => {
    expect(remarkLine({ level: 'bloquant', file: 'a.ts', text: 'Typo' })).toBe('- a.ts : Typo')
    expect(remarkLine({ level: 'question', text: 'Pourquoi ?' })).toBe('- Pourquoi ?')
  })
})
