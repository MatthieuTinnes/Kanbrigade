import { Octokit } from '@octokit/rest'
import type { CiCheck, CiCheckState } from '@kanbrigade/shared'
import {
  ForgeError,
  type ArtifactRef,
  type ForgeAccount,
  type ForgeClient,
  type PullRequestInfo,
  type RepoTarget,
} from './forge-client.js'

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
    return {
      number: data.number,
      url: data.html_url,
      state: data.merged_at ? 'merged' : data.state === 'closed' ? 'closed' : 'open',
      draft: data.draft ?? false,
      title: data.title,
      headSha: data.head.sha,
    }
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
