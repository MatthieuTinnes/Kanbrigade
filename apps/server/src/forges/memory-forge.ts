import type { CiCheck, MergeMethod } from '@kanbrigade/shared'
import type {
  ArtifactRef,
  CommitInfo,
  ForgeClient,
  ForgeThread,
  IssueInfo,
  PullRequestInfo,
  ThreadComment,
} from './forge-client.js'

/** A pull request of the memory forge, with what the client methods read. */
export interface MemoryPull extends PullRequestInfo {
  files: string[]
  checks: CiCheck[]
  /** More checks to come than `checks` lists. */
  checksExpected: boolean
}

/**
 * Forge held in memory, for the tests (server and end-to-end): issues, pull requests, comments,
 * and what was published or merged, all driven and read by the test.
 */
export class MemoryForge implements ForgeClient {
  readonly pulls = new Map<number, MemoryPull>()
  readonly issues = new Map<number, IssueInfo>()
  readonly comments: ThreadComment[] = []
  readonly reviews: { pr: number; sha: string; body: string }[] = []
  readonly merges: { pr: number; method: MergeMethod; sha: string }[] = []
  /** `<comment id>:<reaction>` */
  readonly reactions: string[] = []
  /** Set to make every call fail, or every merge. */
  failure?: Error
  mergeFailure?: Error
  account = 'owner'
  readonly #commits = new Map<number, CommitInfo[]>()
  #commentId = 1

  constructor(readonly baseUrl = 'https://github.com/moi/carnet') {}

  /**
   * Adds or changes a pull request; what is left out keeps its value, or takes a plain default.
   * A new `headSha` adds a commit.
   */
  setPull(pull: Partial<MemoryPull> & { number: number }): MemoryPull {
    const next: MemoryPull = {
      url: `${this.baseUrl}/pull/${pull.number}`,
      state: 'open',
      draft: false,
      title: `PR ${pull.number}`,
      headSha: `sha-${pull.number}`,
      author: 'contributor',
      headBranch: `feature-${pull.number}`,
      baseBranch: 'main',
      labels: [],
      body: '',
      sameRepo: true,
      createdAt: new Date().toISOString(),
      conflicts: false,
      files: ['src/index.ts'],
      checks: [{ name: 'build', state: 'success' }],
      checksExpected: false,
      ...this.pulls.get(pull.number),
      ...pull,
    }
    this.pulls.set(pull.number, next)
    const commits = this.#commits.get(pull.number) ?? []
    if (!commits.some((c) => c.sha === next.headSha)) {
      commits.push({ sha: next.headSha, signature: `commit ${next.headSha}` })
    }
    this.#commits.set(pull.number, commits)
    return next
  }

  /** Replaces the commits of a pull request, as a forced push does. */
  setCommits(pr: number, commits: CommitInfo[]) {
    this.#commits.set(pr, commits)
    this.#pull(pr).headSha = commits.at(-1)!.sha
  }

  setIssue(issue: Partial<IssueInfo> & { number: number }): IssueInfo {
    const next: IssueInfo = {
      url: `${this.baseUrl}/issues/${issue.number}`,
      title: `Issue ${issue.number}`,
      body: '',
      author: 'reporter',
      labels: [],
      createdAt: new Date().toISOString(),
      ...this.issues.get(issue.number),
      ...issue,
    }
    this.issues.set(issue.number, next)
    return next
  }

  /** A comment someone writes on the forge. */
  addComment(thread: ForgeThread, author: string, body: string): ThreadComment {
    const comment = {
      id: String(this.#commentId++),
      author,
      body,
      createdAt: new Date().toISOString(),
      thread,
    }
    this.comments.push(comment)
    return comment
  }

  #check() {
    if (this.failure) throw this.failure
  }

  #pull(number: number): MemoryPull {
    this.#check()
    const pull = this.pulls.get(number)
    if (!pull) throw Object.assign(new Error(`No pull request #${number}`), { status: 404 })
    return pull
  }

  async findPullRequest(branch: string): Promise<PullRequestInfo | undefined> {
    this.#check()
    return [...this.pulls.values()].find((p) => p.headBranch === branch)
  }
  async getPullRequest(number: number): Promise<PullRequestInfo> {
    return { ...this.#pull(number) }
  }
  async checks(pr: PullRequestInfo): Promise<CiCheck[]> {
    return this.#pull(pr.number).checks
  }
  async checksExpected(pr: PullRequestInfo): Promise<boolean> {
    return this.#pull(pr.number).checksExpected
  }
  async artifacts(): Promise<ArtifactRef[]> {
    return []
  }
  async downloadArtifact(artifact: ArtifactRef): Promise<Uint8Array> {
    return new Uint8Array(artifact.size ?? 0)
  }
  async listIssues({ label }: { label?: string }): Promise<IssueInfo[]> {
    this.#check()
    const wanted = label?.toLowerCase()
    return [...this.issues.values()].filter(
      (i) => !wanted || i.labels.some((l) => l.toLowerCase() === wanted),
    )
  }
  async getIssue(number: number): Promise<IssueInfo> {
    this.#check()
    const issue = this.issues.get(number)
    if (!issue) throw Object.assign(new Error(`No issue #${number}`), { status: 404 })
    return issue
  }
  async listPullRequests(): Promise<PullRequestInfo[]> {
    this.#check()
    return [...this.pulls.values()].filter((p) => p.state === 'open').map((p) => ({ ...p }))
  }
  async changedFiles(pr: number): Promise<string[]> {
    return this.#pull(pr).files
  }
  async commits(pr: number): Promise<CommitInfo[]> {
    this.#check()
    return [...(this.#commits.get(pr) ?? [])]
  }
  async recentComments(since: string): Promise<ThreadComment[]> {
    this.#check()
    return this.comments.filter((c) => c.createdAt >= since)
  }
  async comment(thread: ForgeThread, body: string): Promise<void> {
    this.#check()
    this.addComment(thread, this.account, body)
  }
  async react(_thread: ForgeThread, commentId: string, reaction: 'eyes'): Promise<void> {
    this.reactions.push(`${commentId}:${reaction}`)
  }
  async postReview(pr: number, review: { sha: string; body: string }): Promise<void> {
    this.#check()
    this.reviews.push({ pr, ...review })
  }
  async merge(pr: number, options: { method: MergeMethod; sha: string }): Promise<void> {
    const pull = this.#pull(pr)
    if (this.mergeFailure) throw this.mergeFailure
    if (pull.headSha !== options.sha) {
      throw Object.assign(new Error('Head branch was modified'), { status: 409 })
    }
    this.merges.push({ pr, ...options })
    pull.state = 'merged'
  }
  async login(): Promise<string> {
    this.#check()
    return this.account
  }
}
