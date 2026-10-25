import { Gitlab } from '@gitbeaker/rest'
import { Octokit } from '@octokit/rest'
import type { ForgeRepository, RepoVisibility } from '@kanbrigade/shared'
import { ForgeError } from './forge-client.js'

export interface NewRepositoryRequest {
  name: string
  namespace?: string
  description?: string
  visibility: RepoVisibility
}

/** Dépôt tout juste créé, initialisé avec un README pour pouvoir être cloné. */
export interface NewRepository {
  /** URL HTTPS : le clone s'authentifie avec `gh`/`glab`, qui ont servi à créer le dépôt. */
  repoUrl: string
  defaultBranch: string
  webUrl: string
}

/** Plafond de dépôts lus par forge, les plus récemment actifs d'abord. */
const MAX_REPOSITORIES = 500

export type RepositoryInfo = Omit<ForgeRepository, 'projectId'>

/** Dépôts du compte du jeton, de ses organisations et ceux où il collabore ; sans les archivés. */
export async function listGithubRepositories(
  token: string,
  options: { fetch?: typeof fetch } = {},
): Promise<RepositoryInfo[]> {
  const octokit = new Octokit({
    auth: token,
    userAgent: 'kanbrigade',
    request: { fetch: options.fetch, timeout: 30_000 },
  })
  let count = 0
  const repos = await octokit.paginate(
    octokit.rest.repos.listForAuthenticatedUser,
    { per_page: 100, sort: 'pushed' },
    (response, done) => {
      count += response.data.length
      if (count >= MAX_REPOSITORIES) done()
      return response.data
    },
  )
  return repos
    .filter((r) => !r.archived)
    .slice(0, MAX_REPOSITORIES)
    .map((r) => ({
      forge: 'github',
      fullName: r.full_name,
      repoUrl: r.clone_url,
      defaultBranch: r.default_branch || undefined,
      description: r.description ?? undefined,
      private: r.private,
      updatedAt: r.pushed_at ?? r.updated_at ?? undefined,
    }))
}

/** Projets GitLab dont le jeton est membre ; sans les archivés. */
export async function listGitlabRepositories(
  host: string,
  token: string,
): Promise<RepositoryInfo[]> {
  const api = new Gitlab({ host: host.replace(/\/+$/, ''), token, queryTimeout: 30_000 })
  const projects = await api.Projects.all({
    membership: true,
    archived: false,
    orderBy: 'last_activity_at',
    sort: 'desc',
    perPage: 100,
    maxPages: MAX_REPOSITORIES / 100,
  })
  return projects.map((p) => ({
    forge: 'gitlab',
    fullName: p.path_with_namespace,
    repoUrl: p.http_url_to_repo,
    defaultBranch: p.default_branch || undefined,
    description: p.description || undefined,
    private: p.visibility !== 'public',
    updatedAt: p.last_activity_at,
  }))
}

/** Dépôt GitHub, sur le compte du jeton ou dans une organisation. */
export async function createGithubRepository(
  token: string,
  request: NewRepositoryRequest,
  options: { fetch?: typeof fetch } = {},
): Promise<NewRepository> {
  const octokit = new Octokit({
    auth: token,
    userAgent: 'kanbrigade',
    request: { fetch: options.fetch, timeout: 30_000 },
  })
  const login = (await octokit.rest.users.getAuthenticated()).data.login
  const params = { name: request.name, description: request.description, auto_init: true }
  const inOrg = request.namespace && request.namespace.toLowerCase() !== login.toLowerCase()
  if (!inOrg && request.visibility === 'internal') {
    throw new ForgeError('La visibilité « interne » n’existe que dans une organisation GitHub')
  }
  const { data } = inOrg
    ? await octokit.rest.repos.createInOrg({
        ...params,
        org: request.namespace!,
        // `internal` est accepté par les organisations d'une entreprise, absent des types d'Octokit.
        visibility: request.visibility as 'private' | 'public',
      })
    : await octokit.rest.repos.createForAuthenticatedUser({
        ...params,
        private: request.visibility === 'private',
      })
  return {
    repoUrl: data.clone_url,
    defaultBranch: data.default_branch ?? 'main',
    webUrl: data.html_url,
  }
}

/** Projet GitLab, dans l'espace personnel du jeton ou dans un groupe. */
export async function createGitlabRepository(
  host: string,
  token: string,
  request: NewRepositoryRequest,
): Promise<NewRepository> {
  const api = new Gitlab({ host: host.replace(/\/+$/, ''), token, queryTimeout: 30_000 })
  const namespaceId = request.namespace
    ? (await api.Namespaces.show(request.namespace)).id
    : undefined
  const project = await api.Projects.create({
    name: request.name,
    path: request.name,
    namespaceId,
    description: request.description,
    visibility: request.visibility,
    initializeWithReadme: true,
  })
  return {
    repoUrl: project.http_url_to_repo,
    defaultBranch: project.default_branch || 'main',
    webUrl: project.web_url,
  }
}
