import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import {
  ApiError,
  CreateRepositoryBody,
  ForgeCli,
  ForgeKind,
  ForgeRepositories,
  ForgeTokenStatus,
  LoginSession,
  Project,
  TicketForgeStatus,
} from '@kanbrigade/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { ownedProjects } from '../auth/ownership.js'
import { notFound } from '../lib/http-error.js'
import { maskProject, type ProjectService } from '../projects/project-service.js'
import { TicketParams } from '../lib/route-params.js'
import type { DevApkService } from '../apks/dev-apk-service.js'
import type { ForgeCliService } from './forge-clis.js'
import type { ForgeService } from './forge-service.js'

const CliParams = z.object({ forge: ForgeKind })

export const forgeRoutes: FastifyPluginAsyncZod<{
  forge: ForgeService
  clis: ForgeCliService
  devApks: DevApkService
  projects: ProjectService
}> = async (app, { forge, clis, devApks, projects }) => {
  app.get(
    '/forge',
    {
      schema: {
        tags: ['forges'],
        description: 'State of the tickets’ PRs, CI and APKs (of one project or all).',
        querystring: z.object({ projectId: z.string().optional() }),
        response: { 200: z.array(TicketForgeStatus) },
      },
    },
    (request) => {
      const mine = ownedProjects(projects, request)
      return forge.list(request.query.projectId).filter((status) => mine.has(status.projectId))
    },
  )

  app.get(
    '/forge/repositories',
    {
      schema: {
        tags: ['forges'],
        description:
          'Repositories readable with the GitHub and GitLab tokens, to pick the one of a new project.',
        response: { 200: ForgeRepositories },
      },
    },
    (request) => forge.listRepositories(request.user!.id),
  )

  app.post(
    '/projects/repository',
    {
      schema: {
        tags: ['projects'],
        description:
          'Creates a repository on GitHub or GitLab (visibility of choice), then the project that clones it.',
        body: CreateRepositoryBody,
        response: { 202: Project, 409: ApiError, 422: ApiError },
      },
    },
    async (request, reply) =>
      reply
        .code(202)
        .send(maskProject(await forge.createRepository(request.body, request.user!.id))),
  )

  app.get(
    '/projects/:projectId/tickets/:id/forge',
    {
      schema: {
        tags: ['forges'],
        params: TicketParams,
        response: { 200: TicketForgeStatus, 404: ApiError },
      },
    },
    (request) => {
      const status = forge.get(request.params.projectId, request.params.id)
      if (!status) throw notFound('trackedPrNotFound')
      return status
    },
  )

  app.post(
    '/projects/:projectId/tickets/:id/forge/refresh',
    {
      schema: {
        tags: ['forges'],
        description: 'Queries the forge right away (PR, CI, APK).',
        params: TicketParams,
        response: { 200: TicketForgeStatus, 404: ApiError, 422: ApiError },
      },
    },
    async (request) => {
      const status = await forge.refresh(request.params.projectId, request.params.id)
      if (!status) throw notFound('ticketPrNotFound')
      return status
    },
  )

  app.get(
    '/apks/:token/:fileName',
    {
      // Opened from the phone through the QR code, without a session: the token is the key.
      config: { public: true },
      schema: {
        tags: ['forges'],
        description:
          'Downloads the APK built by the CI or the dev agent. The random token of the link is ' +
          'the key: it is the address of the QR code.',
        params: z.object({ token: z.string(), fileName: z.string() }),
      },
    },
    async (request, reply) => {
      const apk = forge.apkFile(request.params.token) ?? devApks.file(request.params.token)
      const size = apk && (await stat(apk.path).catch(() => undefined))?.size
      if (!apk || size === undefined) throw notFound('apkNotFound')
      return reply
        .type('application/vnd.android.package-archive')
        .header('content-length', size)
        .header('content-disposition', `attachment; filename="${apk.fileName.replace(/"/g, '')}"`)
        .header('cache-control', 'private, max-age=3600')
        .send(createReadStream(apk.path))
    },
  )

  app.get(
    '/settings/forges',
    {
      schema: {
        tags: ['settings'],
        description:
          'GitHub and GitLab tokens used to read PRs, CI and artifacts, and state of gh and glab.',
        querystring: z.object({ force: z.stringbool().optional() }),
        response: { 200: z.array(ForgeTokenStatus) },
      },
    },
    (request) => forge.tokenStatus(request.user!.id, request.query.force),
  )

  app.get(
    '/forge-clis',
    {
      schema: {
        tags: ['forges'],
        description: '`gh` and `glab`, installed on demand for the agents to open the PRs.',
        response: { 200: z.array(ForgeCli) },
      },
    },
    () => clis.list(),
  )

  app.post(
    '/forge-clis/:forge/install',
    {
      // Tools shared by every user: the administrators install and remove them.
      config: { admin: true },
      schema: { tags: ['forges'], params: CliParams, response: { 202: ForgeCli } },
    },
    async (request, reply) => reply.code(202).send(clis.install(request.params.forge)),
  )

  app.delete(
    '/forge-clis/:forge',
    {
      // Tools shared by every user: the administrators install and remove them.
      config: { admin: true },
      schema: { tags: ['forges'], params: CliParams, response: { 200: ForgeCli, 409: ApiError } },
    },
    (request) => clis.uninstall(request.params.forge),
  )

  /** Opens `gh auth login` or `glab auth login` in tmux; terminal at `/ws/forges/:forge/login`. */
  app.post(
    '/forge-clis/:forge/login',
    {
      schema: {
        tags: ['forges'],
        params: CliParams,
        response: { 200: LoginSession, 409: ApiError },
      },
    },
    async (request) => ({ session: await clis.startLogin(request.params.forge, request.user!.id) }),
  )
}
