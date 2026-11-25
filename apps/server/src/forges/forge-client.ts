import type { CiCheck, ErrorCode, Forge, PullRequestState } from '@kanbrigade/shared'
import { HttpError, type ErrorArgs } from '../lib/http-error.js'

export interface PullRequestInfo {
  number: number
  url: string
  state: PullRequestState
  draft: boolean
  title: string
  headSha: string
}

/** Artifact archive produced by the CI (GitHub Actions artifact, GitLab job). */
export interface ArtifactRef {
  id: string
  name: string
  size?: number
}

/** Reads the PRs/MRs, CI and artifacts of a repository, through its forge's API. */
export interface ForgeClient {
  findPullRequest(branch: string): Promise<PullRequestInfo | undefined>
  getPullRequest(number: number): Promise<PullRequestInfo>
  checks(pr: PullRequestInfo): Promise<CiCheck[]>
  /** Archives produced by the finished jobs on the PR's latest commit. */
  artifacts(pr: PullRequestInfo): Promise<ArtifactRef[]>
  /** Content of the archive (zip). */
  downloadArtifact(artifact: ArtifactRef): Promise<Uint8Array>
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
