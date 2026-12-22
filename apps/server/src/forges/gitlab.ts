import { Gitlab, type JobSchema, type MergeRequestSchema } from '@gitbeaker/rest'
import type { CiCheck, CiCheckState, MergeMethod, PullRequestState } from '@kanbrigade/shared'
import {
  commitSignature,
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

/** A `commented` event of the project, with what the client reads. */
interface NoteEvent {
  note?: {
    id: number
    body: string
    system: boolean
    created_at: string
    noteable_type: string
    noteable_iid?: number
    author: { username: string }
  }
}

/** An issue as gitbeaker returns it, with what the client reads. */
interface GitlabIssue {
  iid: number
  web_url: string
  title: string
  description?: string | null
  created_at: string
  labels?: (string | { name: string })[]
  author: { username: string }
}

type GitlabApi = InstanceType<typeof Gitlab<false>>
type Job = JobSchema

/** GitLab (gitlab.com or a self-hosted instance) through `@gitbeaker/rest`. */
export class GitLabClient implements ForgeClient {
  readonly #api: GitlabApi
  readonly #project: string
  /** Jobs of the last pipeline read, reused for the artifacts. */
  #jobs = new Map<string, Job[]>()

  constructor(target: RepoTarget, token: string, host?: string) {
    this.#project = target.path
    this.#api = new Gitlab({
      host: host?.replace(/\/+$/, '') || `https://${target.host}`,
      token,
      queryTimeout: 30_000,
    })
  }

  async findPullRequest(branch: string): Promise<PullRequestInfo | undefined> {
    const list = await this.#api.MergeRequests.all({
      projectId: this.#project,
      sourceBranch: branch,
      orderBy: 'created_at',
      sort: 'desc',
      perPage: 5,
      maxPages: 1,
    })
    const mr = list[0]
    return mr ? this.getPullRequest(mr.iid) : undefined
  }

  async getPullRequest(number: number): Promise<PullRequestInfo> {
    const mr = await this.#api.MergeRequests.show(this.#project, number)
    const state: PullRequestState =
      mr.state === 'merged' ? 'merged' : mr.state === 'opened' ? 'open' : 'closed'
    const jobs = mr.head_pipeline
      ? await this.#api.Jobs.all(this.#project, {
          pipelineId: mr.head_pipeline.id,
          perPage: 100,
          maxPages: 3,
        })
      : []
    this.#jobs.set(mr.sha, jobs)
    return { ...mergeRequest(mr), state }
  }

  async listIssues({ label, since }: { label?: string; since?: string }): Promise<IssueInfo[]> {
    const issues = await this.#api.Issues.all({
      projectId: this.#project,
      state: 'opened',
      ...(label && { labels: label }),
      ...(since && { updatedAfter: since }),
      perPage: 100,
    })
    return (issues as unknown as GitlabIssue[]).map(issueInfo)
  }

  async getIssue(number: number): Promise<IssueInfo> {
    const issue = await this.#api.Issues.show(number, { projectId: this.#project })
    return issueInfo(issue as unknown as GitlabIssue)
  }

  async listPullRequests(): Promise<PullRequestInfo[]> {
    const list = await this.#api.MergeRequests.all({
      projectId: this.#project,
      state: 'opened',
      perPage: 100,
    })
    return list.map((mr) => mergeRequest(mr as unknown as MergeRequestSchema))
  }

  async changedFiles(pr: number): Promise<string[]> {
    const diffs = await this.#api.MergeRequests.allDiffs(this.#project, pr, { perPage: 100 })
    return diffs.map((diff) => diff.new_path)
  }

  async commits(pr: number): Promise<CommitInfo[]> {
    const commits = await this.#api.MergeRequests.allCommits(this.#project, pr, { perPage: 100 })
    return commits.map((c) => ({
      sha: c.id,
      signature: commitSignature(String(c.authored_date ?? ''), String(c.message ?? c.title)),
    }))
  }

  async recentComments(since: string): Promise<ThreadComment[]> {
    // `after` is a day, excluded: the day before, then the exact time.
    const after = new Date(Date.parse(since) - 24 * 3_600_000).toISOString().slice(0, 10)
    const events = (await this.#api.Events.all({
      projectId: this.#project,
      action: 'commented',
      after,
      sort: 'asc',
      perPage: 100,
    })) as unknown as NoteEvent[]
    return events.flatMap(({ note }) => {
      const kind = note && NOTEABLE_KINDS[note.noteable_type]
      if (!note?.noteable_iid || !kind || note.system) return []
      const createdAt = new Date(note.created_at).toISOString()
      if (createdAt < since) return []
      return [
        {
          id: String(note.id),
          author: note.author.username,
          body: note.body,
          createdAt,
          thread: { kind, number: note.noteable_iid },
        },
      ]
    })
  }

  async comment(thread: ForgeThread, body: string): Promise<void> {
    if (thread.kind === 'issue') {
      await this.#api.IssueNotes.create(this.#project, thread.number, body)
    } else {
      await this.#api.MergeRequestNotes.create(this.#project, thread.number, body)
    }
  }

  async react(thread: ForgeThread, commentId: string, reaction: 'eyes'): Promise<void> {
    const emojis =
      thread.kind === 'issue'
        ? this.#api.IssueNoteAwardEmojis
        : this.#api.MergeRequestNoteAwardEmojis
    await emojis.award(this.#project, thread.number, Number(commentId), reaction)
  }

  async postReview(pr: number, review: { sha: string; body: string }): Promise<void> {
    await this.#api.MergeRequestNotes.create(this.#project, pr, review.body)
  }

  /** With `rebase`, the project's own merge method applies: a rebase first would change the sha. */
  async merge(pr: number, options: { method: MergeMethod; sha: string }): Promise<void> {
    await this.#api.MergeRequests.accept(this.#project, pr, {
      sha: options.sha,
      squash: options.method === 'squash',
    })
  }

  /** The jobs of a pipeline are all known from its start. */
  async checksExpected(): Promise<boolean> {
    return false
  }

  async login(): Promise<string> {
    return (await this.#api.Users.showCurrentUser()).username
  }

  async checks(pr: PullRequestInfo): Promise<CiCheck[]> {
    return (await this.#pipelineJobs(pr)).map((job) => ({
      name: job.name,
      state: jobState(job),
      url: job.web_url,
    }))
  }

  async artifacts(pr: PullRequestInfo): Promise<ArtifactRef[]> {
    return (await this.#pipelineJobs(pr))
      .filter((job) => job.status === 'success')
      .flatMap((job) => {
        const archive = job.artifacts?.find((a) => a.file_type === 'archive')
        return archive ? [{ id: String(job.id), name: job.name, size: archive.size }] : []
      })
  }

  async downloadArtifact(artifact: ArtifactRef): Promise<Uint8Array> {
    const blob = await this.#api.JobArtifacts.downloadArchive(this.#project, {
      jobId: Number(artifact.id),
    })
    return new Uint8Array(await blob.arrayBuffer())
  }

  async #pipelineJobs(pr: PullRequestInfo): Promise<Job[]> {
    if (!this.#jobs.has(pr.headSha)) await this.getPullRequest(pr.number)
    return this.#jobs.get(pr.headSha) ?? []
  }
}

/** A merge request as `PullRequestInfo`, from the list or from `show`. */
function mergeRequest(mr: MergeRequestSchema): PullRequestInfo {
  const state: PullRequestState =
    mr.state === 'merged' ? 'merged' : mr.state === 'opened' ? 'open' : 'closed'
  return {
    number: mr.iid,
    url: mr.web_url,
    state,
    draft: Boolean(mr.draft),
    title: mr.title,
    headSha: mr.sha,
    author: mr.author.username,
    headBranch: mr.source_branch,
    baseBranch: mr.target_branch,
    labels: (mr.labels as (string | { name: string })[]).map((l) =>
      typeof l === 'string' ? l : l.name,
    ),
    body: mr.description ?? '',
    sameRepo: mr.source_project_id === mr.target_project_id,
    createdAt: mr.created_at,
    conflicts: mr.has_conflicts,
  }
}

/** Where a note GitLab tells about can be answered. */
const NOTEABLE_KINDS: Record<string, ForgeThread['kind'] | undefined> = {
  Issue: 'issue',
  MergeRequest: 'pr',
}

function issueInfo(issue: GitlabIssue): IssueInfo {
  return {
    number: issue.iid,
    url: issue.web_url,
    title: issue.title,
    body: issue.description ?? '',
    author: issue.author.username,
    labels: (issue.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name)),
    createdAt: issue.created_at,
  }
}

/** Account of the token: validates the token. */
export async function gitlabAccount(host: string, token: string): Promise<ForgeAccount> {
  const api = new Gitlab({ host: host.replace(/\/+$/, ''), token, queryTimeout: 15_000 })
  return gitlabIdentity(await api.Users.showCurrentUser())
}

/** Commit identity of a GitLab account: its name (or username) and its commit email. */
export function gitlabIdentity(user: {
  username: string
  name?: string | null
  commit_email?: string | null
  public_email?: string | null
  email?: string | null
}): ForgeAccount {
  return {
    login: user.username,
    name: user.name?.trim() || user.username,
    email:
      user.commit_email?.trim() || user.public_email?.trim() || user.email?.trim() || undefined,
  }
}

function jobState(job: Job): CiCheckState {
  switch (job.status) {
    case 'success':
      return 'success'
    case 'failed':
      return job.allow_failure ? 'skipped' : 'failure'
    case 'canceled':
      return 'failure'
    case 'skipped':
    case 'manual':
      return 'skipped'
    default:
      return 'pending'
  }
}
