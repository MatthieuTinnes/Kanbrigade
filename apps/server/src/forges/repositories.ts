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

/** Freshly created repository, initialized with a README so that it can be cloned. */
export interface NewRepository {
  /** HTTPS URL: the clone authenticates with `gh`/`glab`, which created the repository. */
  repoUrl: string
  defaultBranch: string
  webUrl: string
}

/** Cap on repositories read per forge, most recently active first. */
const MAX_REPOSITORIES = 500

export type RepositoryInfo = Omit<ForgeRepository, 'projectId'>

/** Unarchived repositories of the token's account, of its organizations and those it joins. */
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

/** GitLab projects the token is a member of; without the archived ones. */
export async function listGitlabRepositories(
  host: string,
  token: string,
): Promise<RepositoryInfo[]> {
  const api = new Gitlab({ host: host.replace(/\/+$/, ''), token, queryTimeout: 30_000 })
  // Offset pagination (GitLab's keyset one only orders by id): the default at runtime, but the
  // types assume keyset since gitbeaker 44.
  const projects = await api.Projects.all<false, 'offset'>({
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

/** GitHub repository, on the token's account or in an organization. */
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
        // `internal` is accepted by enterprise organizations, missing from Octokit's types.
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

/** GitLab project, in the token's personal namespace or in a group. */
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
