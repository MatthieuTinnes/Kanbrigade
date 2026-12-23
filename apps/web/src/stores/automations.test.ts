import type { AutomationExecution, JournalEntry, ProjectAutomations } from '@kanbrigade/shared'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { useAutomationsStore } from './automations'

vi.mock('@/api/client', () => ({
  api: {
    automations: vi.fn(),
    automationJournal: vi.fn(),
    automationSettings: vi.fn(),
    automationsOverview: vi.fn(),
    executions: vi.fn(),
    openExecutions: vi.fn(),
  },
}))

const execution = (id: string, projectId: string, state: AutomationExecution['state']) =>
  ({ id, projectId, state, createdAt: `2026-01-0${id}` }) as AutomationExecution
const line = (id: number) => ({ id, projectId: 'a', at: `2026-01-0${id}` }) as JournalEntry
const overview = (projectId: string, journal: JournalEntry[] = []) =>
  ({
    projectId,
    automations: [],
    settings: { enabled: true },
    status: { forge: true },
    journal,
  }) as ProjectAutomations

describe('automations store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.resetAllMocks()
  })

  it('counts what waits in every project, without the ends an outage hid', async () => {
    const store = useAutomationsStore()
    store.upsertExecution(execution('1', 'a', 'approval'))
    store.upsertExecution(execution('2', 'a', 'done'))
    vi.mocked(api.openExecutions).mockResolvedValue([
      execution('3', 'a', 'running'),
      execution('4', 'b', 'question'),
    ])
    await store.loadOpenExecutions()
    expect(store.allWaiting.map((e) => e.id)).toEqual(['4'])
    expect(store.allActive.map((e) => e.id)).toEqual(['3'])
    expect(store.waiting('a')).toEqual([])
    // The page of an ended execution still finds it.
    expect(store.executions.a?.['2']).toBeDefined()
  })

  it('keeps an end that came while the list was in flight', async () => {
    const store = useAutomationsStore()
    let answer!: (list: AutomationExecution[]) => void
    vi.mocked(api.openExecutions).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const loading = store.loadOpenExecutions()
    store.upsertExecution(execution('1', 'a', 'done'))
    answer([execution('1', 'a', 'approval')])
    await loading
    expect(store.allWaiting).toEqual([])
  })

  it('does not cut the journal of a project whose page was opened', async () => {
    const store = useAutomationsStore()
    vi.mocked(api.automations).mockResolvedValue([])
    vi.mocked(api.executions).mockResolvedValue([])
    vi.mocked(api.automationSettings).mockResolvedValue({ enabled: true })
    vi.mocked(api.automationJournal).mockResolvedValue([line(2), line(1)])
    await store.load('a')
    vi.mocked(api.automationsOverview).mockResolvedValue([
      overview('a', [line(2)]),
      overview('b', [line(3)]),
    ])
    await store.loadOverview()
    expect(store.journals.a?.map((e) => e.id)).toEqual([2, 1])
    expect(store.journals.b?.map((e) => e.id)).toEqual([3])
  })
})
