import { existsSync } from 'node:fs'
import fastifyStatic from '@fastify/static'
import fastifySwagger from '@fastify/swagger'
import fastifySwaggerUi from '@fastify/swagger-ui'
import fastifyWebsocket from '@fastify/websocket'
import Fastify from 'fastify'
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod'
import type { Config } from './config.js'
import { openDatabase } from './db/client.js'
import { EventBus } from './events/event-bus.js'
import { healthRoutes } from './routes/health.js'
import { FsTicketStore } from './tickets/fs-ticket-store.js'
import { ticketRoutes } from './tickets/routes.js'
import { wsRoutes } from './ws/routes.js'

export async function buildApp(config: Config) {
  const app = Fastify({
    logger: {
      level: config.logLevel,
      transport: config.isProduction ? undefined : { target: 'pino-pretty' },
    },
  }).withTypeProvider<ZodTypeProvider>()

  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)

  const db = openDatabase(config)
  const events = new EventBus()
  const tickets = new FsTicketStore(config.ticketsDir)
  app.addHook('onClose', () => db.$client.close())

  // Le schéma OpenAPI est la référence pour les clients non TypeScript (app mobile Kotlin…).
  await app.register(fastifySwagger, {
    openapi: { info: { title: 'Kanbrigade API', version: '0.0.0' } },
    transform: jsonSchemaTransform,
  })
  await app.register(fastifySwaggerUi, { routePrefix: '/api/docs' })
  await app.register(fastifyWebsocket)

  await app.register(healthRoutes, { prefix: '/api' })
  await app.register(ticketRoutes, { prefix: '/api', tickets, events })
  await app.register(wsRoutes, { events })

  // En production, Fastify sert le build Vue (SPA : repli sur index.html).
  if (config.webDistDir && existsSync(config.webDistDir)) {
    await app.register(fastifyStatic, { root: config.webDistDir, wildcard: false })
    app.setNotFoundHandler((request, reply) => {
      if (request.method !== 'GET' || request.url.startsWith('/api')) {
        return reply.code(404).send({ error: 'Not found' })
      }
      return reply.sendFile('index.html')
    })
  }

  return app
}

export type App = Awaited<ReturnType<typeof buildApp>>
