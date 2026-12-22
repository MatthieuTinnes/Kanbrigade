import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GitHubClient } from './github.js'
import { GitLabClient } from './gitlab.js'

/** Answers of a fake forge, by `METHOD path`; the requests that change something are kept. */
let answers: Record<string, unknown>
let sent: { request: string; body: unknown }[]

const fakeFetch = async (input: string | URL | Request, init?: RequestInit) => {
  const request = input instanceof Request ? input : new Request(input, init)
  const { pathname } = new URL(request.url)
  const name = `${request.method} ${decodeURIComponent(pathname)}`
  const text = await request.text()
  if (request.method !== 'GET') sent.push({ request: name, body: text ? JSON.parse(text) : {} })
  const known = name in answers
  return new Response(JSON.stringify(known ? answers[name] : { message: `unexpected ${name}` }), {
    status: known ? 200 : 404,
    headers: { 'content-type': 'application/json' },
  })
}

beforeEach(() => {
  answers = {}
  sent = []
  vi.stubGlobal('fetch', fakeFetch)
})
afterEach(() => vi.unstubAllGlobals())

describe('GitHub', () => {
  const REPO = '/repos/moi/carnet'
  const target = { forge: 'github' as const, host: 'github.com', path: 'moi/carnet' }
  const client = () => new GitHubClient(target, 'token', { fetch: fakeFetch as typeof fetch })

  it('reads the comments created since, on issues and pull requests', async () => {
    const at = '2026-01-02T00:00:00Z'
    const comment = (id: number, kind: string, created_at: string) => ({
      id,
      body: `comment ${id}`,
      created_at,
      user: { login: 'alice' },
      issue_url: `https://api.github.com${REPO}/issues/${id}`,
      html_url: `https://github.com/moi/carnet/${kind}/${id}#c`,
    })
    answers[`GET ${REPO}/issues/comments`] = [
      comment(1, 'issues', '2025-12-01T00:00:00Z'),
      comment(2, 'issues', at),
      comment(3, 'pull', at),
    ]
    expect(await client().recentComments('2026-01-01T00:00:00.000Z')).toEqual([
      expect.objectContaining({ id: '2', author: 'alice', thread: { kind: 'issue', number: 2 } }),
      expect.objectContaining({ id: '3', thread: { kind: 'pr', number: 3 } }),
    ])
  })

  it('leaves the pull requests out of the issues', async () => {
    const issue = {
      title: 'Crash',
      html_url: 'https://github.com/moi/carnet/issues/4',
      created_at: '2026-01-01T00:00:00Z',
      user: { login: 'bob' },
      labels: ['a', { name: 'b' }],
    }
    answers[`GET ${REPO}/issues`] = [
      { ...issue, number: 4 },
      { ...issue, number: 5, pull_request: {} },
    ]
    expect(await client().listIssues({ label: 'a' })).toEqual([
      expect.objectContaining({ number: 4, author: 'bob', labels: ['a', 'b'], body: '' }),
    ])
  })

  it('knows a fork, and conflicts GitHub has not worked out yet', async () => {
    const pull = (full_name: string, mergeable: boolean | null) => ({
      number: 6,
      html_url: 'u',
      state: 'open',
      merged_at: null,
      title: 't',
      body: null,
      created_at: '2026-01-01T00:00:00Z',
      mergeable,
      user: { login: 'alice' },
      labels: [],
      head: { sha: 's', ref: 'feat', repo: { full_name } },
      base: { ref: 'main' },
    })
    answers[`GET ${REPO}/pulls/6`] = pull('moi/Carnet', null)
    expect(await client().getPullRequest(6)).toMatchObject({ sameRepo: true, conflicts: undefined })
    answers[`GET ${REPO}/pulls/6`] = pull('other/carnet', false)
    expect(await client().getPullRequest(6)).toMatchObject({ sameRepo: false, conflicts: true })
  })

  it('waits for the check suites at work, not for those that never report', async () => {
    const suites = (status: string, latest_check_runs_count: number) => {
      answers[`GET ${REPO}/commits/s/check-suites`] = {
        total_count: 1,
        check_suites: [{ status, latest_check_runs_count }],
      }
      return client().checksExpected({ headSha: 's' } as never)
    }
    expect(await suites('in_progress', 2)).toBe(true)
    expect(await suites('queued', 0)).toBe(false)
    expect(await suites('completed', 2)).toBe(false)
  })

  it('merges and reviews the commit it is told, and never approves', async () => {
    answers[`PUT ${REPO}/pulls/7/merge`] = {}
    answers[`POST ${REPO}/pulls/7/reviews`] = {}
    answers[`POST ${REPO}/issues/comments/9/reactions`] = {}
    await client().merge(7, { method: 'squash', sha: 's' })
    await client().postReview(7, { sha: 's', body: 'ok' })
    await client().react({ kind: 'pr', number: 7 }, '9', 'eyes')
    expect(sent.map((s) => s.body)).toEqual([
      { sha: 's', merge_method: 'squash' },
      { commit_id: 's', body: 'ok', event: 'COMMENT' },
      { content: 'eyes' },
    ])
  })
})

describe('GitLab', () => {
  const PROJECT = '/api/v4/projects/moi/carnet'
  const target = { forge: 'gitlab' as const, host: 'gitlab.com', path: 'moi/carnet' }
  const client = () => new GitLabClient(target, 'token')

  it('reads the comments of the issues and merge requests, not the system notes', async () => {
    const note = (id: number, noteable_type: string, patch: object = {}) => ({
      note: {
        id,
        body: `note ${id}`,
        system: false,
        created_at: '2026-01-02T01:00:00.000+01:00',
        noteable_type,
        noteable_iid: id,
        author: { username: 'alice' },
        ...patch,
      },
    })
    answers[`GET ${PROJECT}/events`] = [
      note(1, 'Issue'),
      note(2, 'MergeRequest'),
      note(3, 'Commit'),
      note(4, 'Issue', { system: true }),
      note(5, 'Issue', { created_at: '2025-12-31T00:00:00.000Z' }),
    ]
    expect(await client().recentComments('2026-01-01T00:00:00.000Z')).toEqual([
      {
        id: '1',
        author: 'alice',
        body: 'note 1',
        createdAt: '2026-01-02T00:00:00.000Z',
        thread: { kind: 'issue', number: 1 },
      },
      expect.objectContaining({ id: '2', thread: { kind: 'pr', number: 2 } }),
    ])
  })

  it('merges the commit it is told, and comments where it is asked', async () => {
    answers[`PUT ${PROJECT}/merge_requests/7/merge`] = {}
    answers[`POST ${PROJECT}/merge_requests/7/notes`] = {}
    answers[`POST ${PROJECT}/issues/8/notes`] = {}
    await client().merge(7, { method: 'squash', sha: 's' })
    await client().postReview(7, { sha: 's', body: 'review' })
    await client().comment({ kind: 'issue', number: 8 }, 'report')
    expect(sent).toEqual([
      {
        request: `PUT ${PROJECT}/merge_requests/7/merge`,
        body: expect.objectContaining({ sha: 's', squash: true }),
      },
      { request: `POST ${PROJECT}/merge_requests/7/notes`, body: { body: 'review' } },
      { request: `POST ${PROJECT}/issues/8/notes`, body: { body: 'report' } },
    ])
  })

  it('lists the open merge requests with their target and their conflicts', async () => {
    answers[`GET ${PROJECT}/merge_requests`] = [
      {
        iid: 3,
        web_url: 'u',
        state: 'opened',
        draft: false,
        title: 't',
        description: null,
        sha: 's',
        author: { username: 'alice' },
        source_branch: 'feat',
        target_branch: 'main',
        source_project_id: 1,
        target_project_id: 2,
        labels: ['go'],
        has_conflicts: true,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    ]
    expect(await client().listPullRequests()).toEqual([
      expect.objectContaining({
        number: 3,
        sameRepo: false,
        conflicts: true,
        labels: ['go'],
        body: '',
      }),
    ])
  })
})
