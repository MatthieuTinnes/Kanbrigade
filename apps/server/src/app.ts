import { existsSync } from 'node:fs'
import { join } from 'node:path'
import fastifyMultipart from '@fastify/multipart'
import fastifyStatic from '@fastify/static'
import fastifySwagger from '@fastify/swagger'
import fastifySwaggerUi from '@fastify/swagger-ui'
import fastifyWebsocket from '@fastify/websocket'
import { ZodError } from 'zod'
import Fastify from 'fastify'
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod'
import {
  ACTIVE_RUN_STATUSES,
  DEFAULT_USER_ID,
  HarnessId,
  MAX_ATTACHMENT_SIZE,
  withBuiltinProfiles,
} from '@kanbrigade/shared'
import { Accounts } from './accounts/accounts.js'
import { AcpRunner } from './agents/acp-runner.js'
import { AuthService } from './auth/auth-service.js'
import { AutomationService } from './automations/automation-service.js'
import { automationRoutes } from './automations/routes.js'
import { OpenIdProvider, type OidcProvider } from './auth/oidc.js'
import {
  registerHostGuard,
  registerOriginGuard,
  registerSecurityHeaders,
} from './auth/browser-guards.js'
import { registerOwnershipGuard } from './auth/ownership.js'
import { authRoutes, registerAuthGuard } from './auth/routes.js'
import { BrowserService } from './browser/browser-service.js'
import { applyMiseSettings } from './agents/agent-env.js'
import { DevApkService } from './apks/dev-apk-service.js'
import { devApkRoutes } from './apks/routes.js'
import { TmuxSessions } from './agents/tmux.js'
import type { AgentRunner } from './agents/agent-runner.js'
import { AcpChatRunner, type ChatRunner } from './chat/chat-runner.js'
import { ChatService } from './chat/chat-service.js'
import { chatRoutes } from './chat/routes.js'
import type { Config } from './config.js'
import { openDatabase } from './db/client.js'
import { DevToolService } from './dev-tools/dev-tool-service.js'
import { devToolRoutes } from './dev-tools/routes.js'
import { EventBus } from './events/event-bus.js'
import { addToolsToPath, ForgeCliService } from './forges/forge-clis.js'
import { ForgeService, type ForgeConnector } from './forges/forge-service.js'
import { applyGitCredentials } from './forges/git-credentials.js'
import { forgeRoutes } from './forges/routes.js'
import { HarnessService } from './harnesses/harness-service.js'
import { harnessRoutes } from './harnesses/routes.js'
import { errorBody, HttpError, issueCode } from './lib/http-error.js'
import { VERSION } from './lib/version.js'
import { chatMcpRoutes } from './mcp/chat-mcp.js'
import { platformMcpRoutes } from './mcp/platform-mcp.js'
import { PushNotifier } from './notifications/push-notifier.js'
import { PushService, WebPushSender, type PushSender } from './notifications/push-service.js'
import { pushRoutes } from './notifications/routes.js'
import { webhookRoutes } from './notifications/webhook-routes.js'
import { WebhookService } from './notifications/webhook-service.js'
import { loadVapidKeys } from './notifications/vapid.js'
import { PreviewService } from './previews/preview-service.js'
import { previewRoutes, previewSocketRoutes } from './previews/routes.js'
import { ProjectService } from './projects/project-service.js'
import { projectRoutes } from './projects/routes.js'
import { WorktreeCleaner } from './projects/worktree-cleaner.js'
import { Workspaces } from './projects/workspaces.js'
import { healthRoutes } from './routes/health.js'
import { RunService } from './runs/run-service.js'
import { runRoutes } from './runs/routes.js'
import { settingsRoutes } from './settings/routes.js'
import { SettingsService } from './settings/settings-service.js'
import { skillRoutes } from './skills/routes.js'
import { SkillLibraries } from './skills/skill-service.js'
import { userSkillsDir } from './lib/user-dirs.js'
import { systemRoutes } from './system/routes.js'
import { usageRoutes } from './usage/routes.js'
import { userRoutes } from './users/routes.js'
import { UserService } from './users/user-service.js'
import { UsageService } from './usage/usage-service.js'
import { SystemService } from './system/system-service.js'
import { terminalRoutes } from './terminal/routes.js'
import { ticketRoutes } from './tickets/routes.js'
import { TicketArchiver } from './tickets/ticket-archiver.js'
import { TicketService } from './tickets/ticket-service.js'
import { wsRoutes } from './ws/routes.js'

export interface AppOptions {
  /** Agent runners; replaced by fakes in tests. */
  runners?: AgentRunner[]
  /** Forge access; replaced by a fake in tests. */
  forgeConnector?: ForgeConnector
  /** Chat agents; replaced by a fake in the tests. */
  chatRunner?: ChatRunner
  /** SSO of the multi-user mode; replaced by a fake in the tests. */
  oidc?: OidcProvider
  /** Web Push delivery; replaced by a fake in the tests. */
  pushSender?: PushSender
  /** Lets the multi-user mode clone paths of the server: the tests clone a local repository. */
  localRepos?: boolean
}

export async function buildApp(config: Config, options: AppOptions = {}) {
  const app = Fastify({
    logger: {
      level: config.logLevel,
      transport:
        config.isProduction || config.logLevel === 'silent' ? undefined : { target: 'pino-pretty' },
    },
  }).withTypeProvider<ZodTypeProvider>()

  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send(errorBody(error.code, error.params))
    }
    // The shared schemas' own checks give a code; the others, zod's English message.
    const issues = hasZodFastifySchemaValidationErrors(error)
      ? error.validation.map((v) => ({
          message: v.message ?? '',
          params: (v.params as { params?: Record<string, unknown> }).params,
        }))
      : error instanceof ZodError
        ? error.issues.map((issue) => ({
            message: issue.message,
            params: (issue as { params?: Record<string, unknown> }).params,
          }))
        : undefined
    if (issues) {
      const coded = issues.map(issueCode).find((issue) => issue !== undefined)
      return reply
        .code(400)
        .send(
          coded
            ? errorBody(coded.code, coded.params)
            : errorBody('invalidRequest', { detail: (error as Error).message }),
        )
    }
    request.log.error({ err: error }, 'unhandled error')
    const statusCode = (error as { statusCode?: number }).statusCode ?? 500
    return reply
      .code(statusCode)
      .send(
        statusCode < 500
          ? errorBody('unexpected', { detail: (error as Error).message })
          : errorBody('internal'),
      )
  })

  registerOriginGuard(app)
  registerSecurityHeaders(app)
  const db = openDatabase(config)

  const auth = new AuthService(
    db,
    config.auth,
    config.auth.multiUser ? (options.oidc ?? new OpenIdProvider(config.auth.oidc)) : undefined,
    app.log,
  )
  registerAuthGuard(app, auth)

  const events = new EventBus()
  const settings = new SettingsService(db, app.log)
  if (!config.auth.multiUser) {
    registerHostGuard(app, {
      allowedHosts: config.allowedHosts,
      publicUrl: () => settings.instance().publicUrl,
    })
  }
  // Each user's HOME and git credentials: their harness and forge accounts.
  const accounts = new Accounts(config, settings)
  const tmux = new TmuxSessions()
  const harnesses = new HarnessService(config.harnessesDir, events, tmux, app.log, accounts)
  addToolsToPath(config.toolsDir)
  // The server's own git operations: the default user's GitLab instance.
  applyGitCredentials(settings.forUser(DEFAULT_USER_ID))
  settings.onUpdate((s, userId) => userId === DEFAULT_USER_ID && applyGitCredentials(s))
  // The open settings pages read them again (changed from the chat, say).
  settings.onUpdate((_, userId) => events.publish({ type: 'settings.updated', userId }))
  applyMiseSettings(join(config.toolsDir, 'mise'), [config.reposDir, config.worktreesDir])
  const clis = new ForgeCliService(config.toolsDir, events, tmux, settings, accounts, app.log)
  const devTools = new DevToolService(config.toolsDir, events, app.log)
  /** Accounts of a project's owner, for the processes run for the project. */
  const ownerEnv = (projectId: string): Record<string, string> =>
    accounts.env(projects.ownerOf(projectId) ?? DEFAULT_USER_ID)
  const workspaces = new Workspaces(config.reposDir, config.worktreesDir, ownerEnv)
  const projects = new ProjectService(
    db,
    events,
    workspaces,
    config.projectsDir,
    app.log,
    () => harnesses.ready()[0],
    devTools,
    settings,
  )
  // A profile some project's columns still launch cannot leave the library.
  settings.guard((patch, userId) => {
    if (patch.agentProfiles) {
      projects.assertProfilesKept(withBuiltinProfiles(patch.agentProfiles), userId)
    }
  })
  // A server deleted from the MCP catalog disappears from the projects.
  settings.onUpdate(
    (s, userId) =>
      void projects.pruneMcpServers(
        s.mcpServers.map((server) => server.name),
        userId,
      ),
  )
  const skills = new SkillLibraries(
    db,
    events,
    (userId) => userSkillsDir(config, userId),
    (userId) => settings.forUser(userId),
    (userId) => accounts.cli(userId),
  )
  // A skill deleted from the library disappears from the projects.
  events.subscribe((event) => {
    if (event.type === 'skill.deleted') void projects.pruneSkill(event.name, event.userId)
  })
  const tickets = new TicketService(projects, events)
  const forge = new ForgeService(
    db,
    events,
    projects,
    tickets,
    settings,
    accounts,
    config.apksDir,
    app.log,
    options.forgeConnector,
  )
  const devApks = new DevApkService(db, events, config.apksDir, app.log)
  const runs = new RunService(
    db,
    events,
    projects,
    tickets,
    forge,
    workspaces,
    settings,
    accounts,
    tmux,
    harnesses,
    devTools,
    devApks,
    skills,
    config,
    options.runners ?? HarnessId.options.map((id) => new AcpRunner(id, harnesses)),
    app.log,
    { isDisabled: (userId): boolean => users.isDisabled(userId) },
  )
  const users = new UserService(db, projects, runs, config, app.log)
  const automations = new AutomationService(
    db,
    events,
    projects,
    tickets,
    runs,
    forge,
    workspaces,
    settings,
    app.log,
    { isDisabled: (userId) => users.isDisabled(userId) },
  )
  // More agents allowed, in all or per user: the queue may move on.
  settings.onUpdate(() => runs.schedule())
  const chat = new ChatService(
    db,
    events,
    projects,
    tickets,
    forge,
    workspaces,
    settings,
    accounts,
    options.chatRunner ?? new AcpChatRunner(harnesses),
    skills,
    automations,
    config,
    app.log,
  )
  const browser = new BrowserService(
    async () => {
      if (!(await devTools.ensure('chromium'))) {
        throw new Error(`installation failed: ${devTools.get('chromium').error}`)
      }
      return (await devTools.chromiumPath())!
    },
    config.port,
    app.log,
  )
  // Chromium updated: the running browser makes way for the new version.
  events.subscribe((event) => {
    if (event.type !== 'devTool.updated' || event.tool.id !== 'chromium') return
    if (event.tool.status === 'ready' && !event.tool.error) browser.outdated()
  })
  const previews = new PreviewService(
    projects,
    tickets,
    workspaces,
    devTools,
    browser,
    events,
    config.previewsDir,
    config.port,
    app.log,
    ownerEnv,
  )
  const worktreeCleaner = new WorktreeCleaner(
    projects,
    tickets,
    runs,
    workspaces,
    previews,
    events,
    app.log,
  )
  const archiver = new TicketArchiver(projects, tickets, app.log)
  const usage = new UsageService(db)
  const system = new SystemService({
    config,
    settings,
    projects,
    users,
    tickets,
    workspaces,
    runs,
    usage,
    chat,
    previews,
    browser,
    forge,
    automations,
    cleaner: worktreeCleaner,
    harnesses,
    clis,
    devTools,
    log: app.log,
  })
  /** Who owns what an event is about: the WebSocket and the notifications follow it. */
  const audience = {
    ownerOf: (id: string) => projects.ownerOf(id),
    projectOfRun: (id: string) => runs.projectOfRun(id),
    projectOfConversation: (id: string) => chat.projectOf(id),
  }
  const vapidKeys = loadVapidKeys(config.dataDir)
  const push = new PushService(
    db,
    vapidKeys,
    options.pushSender ??
      new WebPushSender(vapidKeys, () => vapidSubject(config, settings.instance().publicUrl)),
    app.log,
  )
  const webhooks = new WebhookService(db, () => settings.instance().publicUrl, app.log)
  const channels = [push, webhooks]
  new PushNotifier(events, tickets, projects, settings, automations, channels, audience, app.log)
  app.addHook('onClose', async () => {
    await archiver.stop()
    await worktreeCleaner.stop()
    await previews.shutdown()
    await browser.shutdown()
    await automations.stop()
    await forge.stop()
    await runs.shutdown()
    await chat.shutdown()
    // Last: what stops above still publishes projects.
    await projects.stop()
    db.$client.close()
  })

  registerOwnershipGuard(app, {
    ownerOf: (id) => projects.ownerOf(id),
    projectOfRun: (id) => runs.projectOfRun(id),
    projectOfQuestion: (id) => runs.projectOfQuestion(id),
    projectOfConversation: (id) => chat.projectOf(id),
  })

  // The OpenAPI schema is the reference for non-TypeScript clients (Kotlin mobile app…).
  await app.register(fastifySwagger, {
    openapi: { info: { title: 'Kanbrigade API', version: VERSION } },
    transform: jsonSchemaTransform,
  })
  await app.register(fastifySwaggerUi, { routePrefix: '/api/docs' })
  await app.register(fastifyWebsocket)
  await app.register(fastifyMultipart, { limits: { fileSize: MAX_ATTACHMENT_SIZE } })

  await app.register(
    async (api) => {
      await api.register(healthRoutes)
      await api.register(authRoutes, { auth })
      await api.register(projectRoutes, {
        projects,
        remoteReposOnly: config.auth.multiUser && !options.localRepos,
      })
      await api.register(ticketRoutes, { projects, tickets, runs, workspaces })
      await api.register(runRoutes, { runs, projects })
      await api.register(chatRoutes, { chat, projects })
      await api.register(settingsRoutes, { settings })
      await api.register(pushRoutes, { push, settings })
      await api.register(webhookRoutes, { webhooks, settings })
      await api.register(harnessRoutes, { harnesses, projects, runs, chat })
      await api.register(forgeRoutes, { forge, clis, devApks, projects })
      await api.register(automationRoutes, { automations, projects })
      await api.register(devApkRoutes, { devApks, projects })
      await api.register(devToolRoutes, {
        tools: devTools,
        miseInUse: () => {
          if (runs.list({ status: ACTIVE_RUN_STATUSES, limit: 1 }).length) {
            return 'miseUsedByRun'
          }
          const previewing = previews.list().some((p) => !['stopped', 'error'].includes(p.status))
          return previewing ? 'miseUsedByPreview' : undefined
        },
      })
      await api.register(previewRoutes, { previews, projects })
      await api.register(skillRoutes, { skills })
      await api.register(systemRoutes, { system })
      await api.register(userRoutes, { users })
      await api.register(usageRoutes, { usage })
    },
    { prefix: '/api' },
  )
  await app.register(wsRoutes, {
    events,
    audience,
  })
  await app.register(terminalRoutes, { runs, harnesses, clis })
  await app.register(previewSocketRoutes, { previews })
  await app.register(platformMcpRoutes, { runs })
  await app.register(chatMcpRoutes, { chat })

  // In production, Fastify serves the Vue build (SPA: fallback to index.html).
  if (config.webDistDir && existsSync(config.webDistDir)) {
    await app.register(fastifyStatic, { root: config.webDistDir })
    app.setNotFoundHandler((request, reply) => {
      const path = request.url.split('?')[0]!
      // A missing file (script, image…) stays a 404: only the SPA routes
      // fall back to index.html.
      if (
        request.method !== 'GET' ||
        /^\/(api|ws|mcp)(\/|$)/.test(path) ||
        /\.[a-z0-9]+$/i.test(path)
      ) {
        return reply.code(404).send(errorBody('routeNotFound'))
      }
      return reply.sendFile('index.html')
    })
  }

  app.addHook('onReady', async () => {
    await harnesses.load()
    await clis.load()
    await devTools.load()
    forge.start()
    await runs.recover()
    automations.start()
    chat.recover()
    archiver.start()
    worktreeCleaner.start()
  })

  return app
}

export type App = Awaited<ReturnType<typeof buildApp>>

/** Contact of the instance for the push services, which refuse a localhost one. */
function vapidSubject(config: Config, publicUrl: string): string {
  if (config.vapidSubject) return config.vapidSubject
  try {
    const url = new URL(publicUrl)
    if (url.protocol === 'https:' && url.hostname !== 'localhost') return url.origin
  } catch {
    // No public address, or not a URL.
  }
  return 'https://github.com/MatthieuTinnes/Kanbrigade'
}
