import type { CiCheck, Forge, PullRequestState } from '@kanbrigade/shared'
import { HttpError } from '../lib/http-error.js'

export interface PullRequestInfo {
  number: number
  url: string
  state: PullRequestState
  draft: boolean
  title: string
  headSha: string
}

/** Archive d'artefacts produite par la CI (artefact GitHub Actions, job GitLab). */
export interface ArtifactRef {
  id: string
  name: string
  size?: number
}

/** Lecture des PR/MR, de la CI et des artefacts d'un dépôt, par l'API de sa forge. */
export interface ForgeClient {
  findPullRequest(branch: string): Promise<PullRequestInfo | undefined>
  getPullRequest(number: number): Promise<PullRequestInfo>
  checks(pr: PullRequestInfo): Promise<CiCheck[]>
  /** Archives produites par les jobs terminés sur le dernier commit de la PR. */
  artifacts(pr: PullRequestInfo): Promise<ArtifactRef[]>
  /** Contenu de l'archive (zip). */
  downloadArtifact(artifact: ArtifactRef): Promise<Uint8Array>
}

/** Dépôt sur une forge : `github.com` + `moi/carnet`, `gitlab.exemple.fr` + `groupe/sous/projet`. */
export interface RepoTarget {
  forge: Exclude<Forge, 'other'>
  host: string
  path: string
}

/** Expected forge failure (missing token, invalid repository, forge unreachable): a 422. */
export class ForgeError extends HttpError {
  constructor(message: string) {
    super(422, message)
  }
}

/**
 * Hôte et chemin d'une URL de dépôt : `git@host:moi/carnet.git`,
 * `ssh://git@host:2222/moi/carnet.git` ou `https://host/moi/carnet`.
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
 * Forge et dépôt d'un projet. Une instance GitLab auto-hébergée sans « gitlab » dans
 * son nom est reconnue grâce à l'instance renseignée dans les réglages, ou à l'URL de la MR.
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
