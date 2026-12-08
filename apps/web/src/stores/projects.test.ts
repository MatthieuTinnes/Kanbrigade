import type { Project, ProjectSummary } from '@kanbrigade/shared'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { useProjectsStore } from './projects'

vi.mock('@/api/client', () => ({
  api: { createProject: vi.fn(), listProjects: vi.fn(), updateProject: vi.fn() },
}))

function summary(status: ProjectSummary['status'], error?: string): ProjectSummary {
  return {
    id: 'demo',
    status,
    ...(error && { error }),
    ticketCount: 0,
    runningCount: 0,
    questionCount: 0,
    worktreeCount: 0,
    invalidTickets: [],
  } as unknown as ProjectSummary
}

/** A promise the test resolves when it wants the response to arrive. */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

describe('projects store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.resetAllMocks()
  })

  it('keeps the clone error an event brought while the project list was in flight', async () => {
    const store = useProjectsStore()
    const list = deferred<ProjectSummary[]>()
    vi.mocked(api.createProject).mockResolvedValue(summary('cloning') as Project)
    vi.mocked(api.listProjects).mockReturnValue(list.promise)

    // POST answered, then the list request goes out.
    const created = store.create({ repoUrl: '/does/not/exist' } as never)
    await vi.waitFor(() => expect(api.listProjects).toHaveBeenCalled())
    // The clone fails fast: both events come before the list, computed while it was cloning.
    store.upsert(summary('cloning'))
    store.upsert(summary('error', 'clone failed'))
    list.resolve([summary('cloning')])
    await created

    expect(store.byId('demo')).toMatchObject({ status: 'error', error: 'clone failed' })
    expect(store.loaded).toBe(true)
  })

  it('takes the listed state when no event came during the request', async () => {
    const store = useProjectsStore()
    store.upsert(summary('cloning'))
    vi.mocked(api.listProjects).mockResolvedValue([summary('ready')])

    await store.fetchAll()

    expect(store.byId('demo')?.status).toBe('ready')
  })

  it('does not bring back a project deleted while the list was in flight', async () => {
    const store = useProjectsStore()
    store.upsert(summary('ready'))
    const list = deferred<ProjectSummary[]>()
    vi.mocked(api.listProjects).mockReturnValue(list.promise)

    const fetched = store.fetchAll()
    store.remove('demo')
    list.resolve([summary('ready')])
    await fetched

    expect(store.projects).toEqual([])
  })
})
