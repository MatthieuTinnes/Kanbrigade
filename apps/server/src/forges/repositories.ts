import { Gitlab } from '@gitbeaker/rest'
import { Octokit } from '@octokit/rest'
import type { RepoVisibility } from '@kanbrigade/shared'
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
