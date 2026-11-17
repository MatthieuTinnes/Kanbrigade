import { Gitlab, type JobSchema } from '@gitbeaker/rest'
import type { CiCheck, CiCheckState, PullRequestState } from '@kanbrigade/shared'
import type {
  ArtifactRef,
  ForgeAccount,
  ForgeClient,
  PullRequestInfo,
  RepoTarget,
} from './forge-client.js'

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
    return {
      number: mr.iid,
      url: mr.web_url,
      state,
      draft: Boolean(mr.draft),
      title: mr.title,
      headSha: mr.sha,
    }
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
