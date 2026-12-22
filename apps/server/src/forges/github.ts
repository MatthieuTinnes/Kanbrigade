import { Octokit } from '@octokit/rest'
import type { CiCheck, CiCheckState, MergeMethod } from '@kanbrigade/shared'
import {
  commitSignature,
  ForgeError,
  type ArtifactRef,
  type CommitInfo,
  type ForgeAccount,
  type ForgeClient,
  type ForgeThread,
  type IssueInfo,
  type PullRequestInfo,
  type RepoTarget,
  type ThreadComment,
} from './forge-client.js'

/** The fields of a GitHub pull request the client reads, in `pulls.get` as in `pulls.list`. */
interface GithubPull {
  number: number
  html_url: string
  state: string
  merged_at: string | null
  draft?: boolean
  title: string
  body: string | null
  created_at: string
  /** Only in `pulls.get`; null while GitHub works it out. */
  mergeable?: boolean | null
  user: { login: string } | null
  labels: { name?: string }[]
  head: { sha: string; ref: string; repo: { full_name: string } | null }
  base: { ref: string }
}

/** The fields of a GitHub issue the client reads. */
interface GithubIssue {
  number: number
  html_url: string
  title: string
  body?: string | null
  created_at: string
  user: { login: string } | null
  labels: (string | { name?: string })[]
}

/** GitHub (github.com) through Octokit. */
export class GitHubClient implements ForgeClient {
  readonly #octokit: Octokit
  readonly #owner: string
  readonly #repo: string

  constructor(target: RepoTarget, token: string, options: { fetch?: typeof fetch } = {}) {
    const [owner, repo] = target.path.split('/')
    if (!owner || !repo) throw new ForgeError('githubRepoInvalid', { path: target.path })
    this.#owner = owner
    this.#repo = repo
    this.#octokit = new Octokit({
      auth: token,
      baseUrl: target.host === 'github.com' ? undefined : `https://${target.host}/api/v3`,
      userAgent: 'kanbrigade',
      request: { fetch: options.fetch, timeout: 30_000 },
    })
  }

  get #repoParams() {
    return { owner: this.#owner, repo: this.#repo }
  }

  async findPullRequest(branch: string): Promise<PullRequestInfo | undefined> {
    const { data } = await this.#octokit.rest.pulls.list({
      ...this.#repoParams,
      head: `${this.#owner}:${branch}`,
      state: 'all',
      per_page: 5,
    })
    const pr = data[0]
    return pr ? this.getPullRequest(pr.number) : undefined
  }

  async getPullRequest(number: number): Promise<PullRequestInfo> {
    const { data } = await this.#octokit.rest.pulls.get({
      ...this.#repoParams,
      pull_number: number,
    })
    return this.#pull(data)
  }

  #pull(data: GithubPull): PullRequestInfo {
    return {
      number: data.number,
      url: data.html_url,
      state: data.merged_at ? 'merged' : data.state === 'closed' ? 'closed' : 'open',
      draft: data.draft ?? false,
      title: data.title,
      headSha: data.head.sha,
      author: data.user?.login ?? '',
      headBranch: data.head.ref,
      baseBranch: data.base.ref,
      labels: data.labels.flatMap((label) => (label.name ? [label.name] : [])),
      body: data.body ?? '',
      sameRepo:
        data.head.repo?.full_name.toLowerCase() === `${this.#owner}/${this.#repo}`.toLowerCase(),
      createdAt: data.created_at,
      conflicts: data.mergeable == null ? undefined : !data.mergeable,
    }
  }

  async listIssues({ label, since }: { label?: string; since?: string }): Promise<IssueInfo[]> {
    const issues = await this.#octokit.paginate(this.#octokit.rest.issues.listForRepo, {
      ...this.#repoParams,
      state: 'open',
      labels: label,
      since,
      per_page: 100,
    })
    // The issues API lists the pull requests too.
    return issues.filter((issue) => !issue.pull_request).map(issueInfo)
  }

  async getIssue(number: number): Promise<IssueInfo> {
    const { data } = await this.#octokit.rest.issues.get({
      ...this.#repoParams,
      issue_number: number,
    })
    return issueInfo(data)
  }

  async listPullRequests(): Promise<PullRequestInfo[]> {
    const pulls = await this.#octokit.paginate(this.#octokit.rest.pulls.list, {
      ...this.#repoParams,
      state: 'open',
      per_page: 100,
    })
    return pulls.map((pr) => this.#pull(pr as GithubPull))
  }

  async changedFiles(pr: number): Promise<string[]> {
    const files = await this.#octokit.paginate(this.#octokit.rest.pulls.listFiles, {
      ...this.#repoParams,
      pull_number: pr,
      per_page: 100,
    })
    return files.map((file) => file.filename)
  }

  async commits(pr: number): Promise<CommitInfo[]> {
    const commits = await this.#octokit.paginate(this.#octokit.rest.pulls.listCommits, {
      ...this.#repoParams,
      pull_number: pr,
      per_page: 100,
    })
    return commits.map(({ sha, commit }) => ({
      sha,
      signature: commitSignature(commit.author?.date ?? '', commit.message),
    }))
  }

  async recentComments(since: string): Promise<ThreadComment[]> {
    const comments = await this.#octokit.paginate(this.#octokit.rest.issues.listCommentsForRepo, {
      ...this.#repoParams,
      since,
      sort: 'created',
      direction: 'asc',
      per_page: 100,
    })
    return comments.flatMap((c) => {
      // `since` is about the last change: an old comment edited since comes back.
      if (c.created_at < since) return []
      const number = Number(c.issue_url.split('/').pop())
      const kind = c.html_url.includes('/pull/') ? ('pr' as const) : ('issue' as const)
      return [
        {
          id: String(c.id),
          author: c.user?.login ?? '',
          body: c.body ?? '',
          createdAt: c.created_at,
          thread: { kind, number },
        },
      ]
    })
  }

  async comment(thread: ForgeThread, body: string): Promise<void> {
    await this.#octokit.rest.issues.createComment({
      ...this.#repoParams,
      issue_number: thread.number,
      body,
    })
  }

  async react(_thread: ForgeThread, commentId: string, reaction: 'eyes'): Promise<void> {
    await this.#octokit.rest.reactions.createForIssueComment({
      ...this.#repoParams,
      comment_id: Number(commentId),
      content: reaction,
    })
  }

  async postReview(pr: number, review: { sha: string; body: string }): Promise<void> {
    await this.#octokit.rest.pulls.createReview({
      ...this.#repoParams,
      pull_number: pr,
      commit_id: review.sha,
      body: review.body,
      event: 'COMMENT',
    })
  }

  async merge(pr: number, options: { method: MergeMethod; sha: string }): Promise<void> {
    await this.#octokit.rest.pulls.merge({
      ...this.#repoParams,
      pull_number: pr,
      sha: options.sha,
      merge_method: options.method,
    })
  }

  async login(): Promise<string> {
    return (await this.#octokit.rest.users.getAuthenticated()).data.login
  }

  async checks(pr: PullRequestInfo): Promise<CiCheck[]> {
    const [runs, statuses] = await Promise.all([
      this.#octokit.rest.checks.listForRef({ ...this.#repoParams, ref: pr.headSha, per_page: 100 }),
      this.#octokit.rest.repos.getCombinedStatusForRef({
        ...this.#repoParams,
        ref: pr.headSha,
        per_page: 100,
      }),
    ])
    return [
      ...runs.data.check_runs.map((run) => ({
        name: run.name,
        state: checkRunState(run.status, run.conclusion),
        url: run.html_url ?? undefined,
      })),
      ...statuses.data.statuses.map((status) => ({
        name: status.context,
        state: commitStatusState(status.state),
        url: status.target_url ?? undefined,
      })),
    ]
  }

  async checksExpected(pr: PullRequestInfo): Promise<boolean> {
    const { data } = await this.#octokit.rest.checks.listSuitesForRef({
      ...this.#repoParams,
      ref: pr.headSha,
      per_page: 100,
    })
    // An app that never reports anything leaves a suite queued, without any check run.
    return data.check_suites.some(
      (suite) => suite.status !== 'completed' && suite.latest_check_runs_count > 0,
    )
  }

  async artifacts(pr: PullRequestInfo): Promise<ArtifactRef[]> {
    const { data } = await this.#octokit.rest.actions.listWorkflowRunsForRepo({
      ...this.#repoParams,
      head_sha: pr.headSha,
      status: 'completed',
      per_page: 30,
    })
    const lists = await Promise.all(
      data.workflow_runs.map((run) =>
        this.#octokit.rest.actions.listWorkflowRunArtifacts({
          ...this.#repoParams,
          run_id: run.id,
          per_page: 100,
        }),
      ),
    )
    return lists
      .flatMap((list) => list.data.artifacts)
      .filter((a) => !a.expired)
      .map((a) => ({ id: String(a.id), name: a.name, size: a.size_in_bytes }))
  }

  async downloadArtifact(artifact: ArtifactRef): Promise<Uint8Array> {
    const { data } = await this.#octokit.rest.actions.downloadArtifact({
      ...this.#repoParams,
      artifact_id: Number(artifact.id),
      archive_format: 'zip',
    })
    return new Uint8Array(data as ArrayBuffer)
  }
}

function issueInfo(issue: GithubIssue): IssueInfo {
  return {
    number: issue.number,
    url: issue.html_url,
    title: issue.title,
    body: issue.body ?? '',
    author: issue.user?.login ?? '',
    labels: issue.labels.flatMap((l) => (typeof l === 'string' ? [l] : l.name ? [l.name] : [])),
    createdAt: issue.created_at,
  }
}

/** Account of the token: validates the token. */
export async function githubAccount(token: string): Promise<ForgeAccount> {
  const octokit = new Octokit({
    auth: token,
    userAgent: 'kanbrigade',
    request: { timeout: 15_000 },
  })
  return githubIdentity((await octokit.rest.users.getAuthenticated()).data)
}

/**
 * Commit identity of a GitHub account: its profile name (or login) and its public email, or
 * else the noreply address GitHub ties to the account (`/user/emails` needs the `user:email`
 * scope).
 */
export function githubIdentity(user: {
  id: number
  login: string
  name?: string | null
  email?: string | null
}): ForgeAccount {
  return {
    login: user.login,
    name: user.name?.trim() || user.login,
    email: user.email?.trim() || `${user.id}+${user.login}@users.noreply.github.com`,
  }
}

function checkRunState(status: string, conclusion: string | null): CiCheckState {
  if (status !== 'completed') return 'pending'
  if (conclusion === 'success') return 'success'
  if (conclusion === 'neutral' || conclusion === 'skipped' || conclusion === 'stale') {
    return 'skipped'
  }
  return 'failure'
}

function commitStatusState(state: string): CiCheckState {
  if (state === 'success') return 'success'
  if (state === 'pending') return 'pending'
  return 'failure'
}
