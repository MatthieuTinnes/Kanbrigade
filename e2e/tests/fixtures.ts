import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  AgentQuestion,
  AgentRun,
  CreateProjectBody,
  Project,
  Ticket,
} from '@kanbrigade/shared'
import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test'
import { E2E_ROOT, fixtureRepo } from '../paths.js'

/** Calls of the API the tests use to set a scene up, or to check what the UI did. */
export class Api {
  constructor(private readonly request: APIRequestContext) {}

  async #json<T>(response: Awaited<ReturnType<APIRequestContext['get']>>): Promise<T> {
    if (!response.ok()) {
      throw new Error(`${response.url()}: ${response.status()} ${await response.text()}`)
    }
    return (await response.json()) as T
  }

  get<T>(url: string) {
    return this.request.get(`/api${url}`).then((r) => this.#json<T>(r))
  }

  post<T>(url: string, data?: object) {
    return this.request.post(`/api${url}`, { data: data ?? {} }).then((r) => this.#json<T>(r))
  }

  patch<T>(url: string, data: object) {
    return this.request.patch(`/api${url}`, { data }).then((r) => this.#json<T>(r))
  }

  /** Creates a project from a fixture repository and waits for its clone. */
  async createProject(name: string, body: Partial<CreateProjectBody> = {}): Promise<Project> {
    const created = await this.post<Project>('/projects', {
      repoUrl: fixtureRepo('demo'),
      name,
      ...body,
    })
    await expect
      .poll(async () => (await this.get<Project>(`/projects/${created.id}`)).status)
      .toBe('ready')
    return this.get<Project>(`/projects/${created.id}`)
  }

  createTicket(projectId: string, title: string, body = '', status?: string) {
    return this.post<Ticket>(`/projects/${projectId}/tickets`, { title, body, status })
  }

  ticket(projectId: string, id: number) {
    return this.get<Ticket>(`/projects/${projectId}/tickets/${id}`)
  }

  startRun(projectId: string, ticketId: number, role: string) {
    return this.post<AgentRun>(`/projects/${projectId}/tickets/${ticketId}/runs`, { role })
  }

  /** Moves a ticket to a column and starts its agent, as the lifecycle of the ticket does. */
  transition(projectId: string, ticketId: number, to: string) {
    return this.post(`/projects/${projectId}/tickets/${ticketId}/transition`, { to })
  }

  runs(projectId: string, ticketId: number) {
    return this.get<AgentRun[]>(`/projects/${projectId}/tickets/${ticketId}/runs`)
  }

  /** Waits for the last run of a ticket to reach a status. */
  async waitForRun(projectId: string, ticketId: number, status: AgentRun['status']) {
    await expect
      .poll(async () => (await this.runs(projectId, ticketId))[0]?.status, { timeout: 15_000 })
      .toBe(status)
    return (await this.runs(projectId, ticketId))[0]!
  }

  async questions(projectId: string) {
    return (await this.get<AgentQuestion[]>('/questions')).filter((q) => q.projectId === projectId)
  }
}

/** Creates a local git repository (one commit on `main`) and returns its path. */
export function createRepo(
  name: string,
  files: Record<string, string> = { 'README.md': `# ${name}\n` },
) {
  const dir = join(E2E_ROOT, 'repos', name)
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir })
  git('add', '.')
  git('-c', 'user.email=e2e@example.com', '-c', 'user.name=E2E', 'commit', '-q', '-m', 'init')
  return dir
}

/** A project name no other test uses (the tests share one server). */
export function uniqueName(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`
}

/** Console errors the tests expect. */
const IGNORED_CONSOLE = [
  // The browser logs each 4xx response the UI handles (a conflict, a missing ticket): the
  // server errors are checked on the responses themselves.
  /^Failed to load resource: the server responded with a status of 4\d\d/,
  // The browser of the tests refuses the notifications and the service worker.
  /service ?worker/i,
  /notification/i,
]

/**
 * Fails a test whose page threw, logged an error or got a 5xx response from the API: the
 * scenarios check the happy path, and these are bugs even when the page looks right.
 */
export const test = base.extend<{ api: Api; pageErrors: string[] }>({
  api: async ({ request }, use) => use(new Api(request)),
  pageErrors: [
    async ({ page }, use, testInfo) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
      page.on('console', (message) => {
        if (message.type() !== 'error') return
        const text = message.text()
        if (!IGNORED_CONSOLE.some((pattern) => pattern.test(text))) errors.push(`console: ${text}`)
      })
      page.on('response', (response) => {
        if (response.status() >= 500) {
          errors.push(`HTTP ${response.status()}: ${response.request().method()} ${response.url()}`)
        }
      })
      await use(errors)
      if (testInfo.status === testInfo.expectedStatus) {
        expect(errors, 'errors in the browser').toEqual([])
      }
    },
    { auto: true },
  ],
})

export { expect }

/** Opens a ticket's page. */
export async function openTicket(page: Page, projectId: string, ticketId: number) {
  await page.goto(`/p/${projectId}/tickets/${ticketId}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}

/** A column of the board, by its title. */
export function boardColumn(page: Page, title: string) {
  return page
    .locator('section.column')
    .filter({ has: page.getByRole('heading', { level: 2, name: title, exact: true }) })
}
