import type { CiCheck, ErrorCode, Forge, MergeMethod, PullRequestState } from '@kanbrigade/shared'
import { HttpError, type ErrorArgs } from '../lib/http-error.js'

export interface PullRequestInfo {
  number: number
  url: string
  state: PullRequestState
  draft: boolean
  title: string
  headSha: string
  /** Login of the author. */
  author: string
  headBranch: string
  baseBranch: string
  labels: string[]
  body: string
  /** The head branch lives in the repository itself, not in a fork. */
  sameRepo: boolean
  createdAt: string
  /** Cannot be merged as it is; undefined: the forge has not worked it out yet. */
  conflicts?: boolean
}

/** An issue of the repository. */
export interface IssueInfo {
  number: number
  url: string
  title: string
  body: string
  author: string
  labels: string[]
  createdAt: string
}

/** Where comments live: an issue, or a pull request (merge request). */
export interface ForgeThread {
  kind: 'issue' | 'pr'
  number: number
}

interface ForgeComment {
  id: string
  /** Login of the author. */
  author: string
  body: string
  createdAt: string
}

/** A comment with the issue or the pull request it is on. */
export interface ThreadComment extends ForgeComment {
  thread: ForgeThread
}

/** A commit of a pull request. */
export interface CommitInfo {
  sha: string
  /** What a rebase keeps of it: see `commitSignature`. */
  signature: string
}

/** Author date and subject of a commit: they tell it apart once a rebase changed its sha. */
export function commitSignature(authoredAt: string, message: string): string {
  const time = Math.floor(Date.parse(authoredAt) / 1000)
  return `${time} ${message.split('\n')[0]!.trim()}`
}

/** Artifact archive produced by the CI (GitHub Actions artifact, GitLab job). */
export interface ArtifactRef {
  id: string
  name: string
  size?: number
}

/**
 * Reads the PRs/MRs, CI and artifacts of a repository through its forge's API, and writes what
 * the automations publish (comments, reviews, merges).
 */
export interface ForgeClient {
  findPullRequest(branch: string): Promise<PullRequestInfo | undefined>
  getPullRequest(number: number): Promise<PullRequestInfo>
  checks(pr: PullRequestInfo): Promise<CiCheck[]>
  /** Archives produced by the finished jobs on the PR's latest commit. */
  artifacts(pr: PullRequestInfo): Promise<ArtifactRef[]>
  /** Content of the archive (zip). */
  downloadArtifact(artifact: ArtifactRef): Promise<Uint8Array>
  /**
   * The CI has more to run on the PR's latest commit than its checks say: GitHub only creates
   * those of a job once the ones it needs are over.
   */
  checksExpected(pr: PullRequestInfo): Promise<boolean>
  /** Open issues, with the label, or changed since the time. */
  listIssues(filter: { label?: string; since?: string }): Promise<IssueInfo[]>
  /** An issue, open or closed. */
  getIssue(number: number): Promise<IssueInfo>
  /** Open pull requests. */
  listPullRequests(): Promise<PullRequestInfo[]>
  /** Paths the pull request changes. */
  changedFiles(pr: number): Promise<string[]>
  commits(pr: number): Promise<CommitInfo[]>
  /** Comments written since the time on the issues and pull requests, oldest first. */
  recentComments(since: string): Promise<ThreadComment[]>
  comment(thread: ForgeThread, body: string): Promise<void>
  /** Marks a comment as seen. */
  react(thread: ForgeThread, commentId: string, reaction: 'eyes'): Promise<void>
  /** Publishes a review of the commit `sha`; it only comments, and never approves. */
  postReview(pr: number, review: { sha: string; body: string }): Promise<void>
  /** Merges exactly the commit `sha`: the forge refuses if the head moved since. */
  merge(pr: number, options: { method: MergeMethod; sha: string }): Promise<void>
  /** Login of the token's account. */
  login(): Promise<string>
}

/** Account of a forge token, with the commit identity it suggests. */
export interface ForgeAccount {
  login: string
  name: string
  /** Missing when the forge exposes no address. */
  email?: string
}

/** Repository on a forge:`github.com` + `me/notebook`, `gitlab.example.com` + `group/sub/proj`. */
export interface RepoTarget {
  forge: Exclude<Forge, 'other'>
  host: string
  path: string
}

/** Expected forge failure (missing token, invalid repository, forge unreachable): a 422. */
export class ForgeError<C extends ErrorCode = ErrorCode> extends HttpError<C> {
  constructor(code: C, ...params: ErrorArgs<C>) {
    super(422, code, ...params)
  }
}

/**
 * Host and path of a repository URL: `git@host:me/notebook.git`,
 * `ssh://git@host:2222/me/notebook.git` or `https://host/me/notebook`.
 */
export function parseRepoUrl(url: string): { host: string; path: string } | undefined {
  const clean = (path: string) => path.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '')
  const scp = url.match(/^(?:[\w.-]+@)?([\w.-]+):(?!\/\/)(.+)$/)
  if (scp && !/^[a-z]+$/i.test(scp[1]!) && !url.includes('://')) {
    return { host: scp[1]!.toLowerCase(), path: clean(scp[2]!) }
  }
  try {
    const parsed = new URL(url)
    const path = clean(parsed.pathname)
    return path ? { host: parsed.hostname.toLowerCase(), path } : undefined
  } catch {
    return undefined
  }
}

/**
 * Forge and repository of a project. A self-hosted GitLab instance without "gitlab" in its
 * name is recognized thanks to the instance set in the settings, or to the MR's URL.
 */
export function resolveRepoTarget(
  project: { repoUrl: string; forge: Forge },
  options: { gitlabUrl?: string; prUrl?: string } = {},
): RepoTarget | undefined {
  const repo = parseRepoUrl(project.repoUrl)
  if (!repo) return undefined
  if (project.forge !== 'other') return { forge: project.forge, ...repo }
  if (hostOf(options.gitlabUrl) === repo.host || options.prUrl?.includes('/-/merge_requests/')) {
    return { forge: 'gitlab', ...repo }
  }
  return undefined
}

function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return undefined
  }
}
