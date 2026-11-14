import { buildApp } from './app.js'
import { config } from './config.js'

const app = await buildApp(config)

/** Closes the server (agents, terminals, previews, database), then leaves with `code`. */
let closing = false
function shutDown(code: number) {
  if (closing) return
  closing = true
  // A close that hangs must not keep a broken server up.
  setTimeout(() => process.exit(code), 10_000).unref()
  void app.close().finally(() => process.exit(code))
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down')
    shutDown(0)
  })
}

// An error nothing caught leaves the server in a state nobody knows: log it, then stop cleanly
// (the container restarts it) rather than keep going.
process.on('uncaughtException', (error, origin) => {
  app.log.fatal({ err: error, origin }, 'uncaught exception: shutting down')
  shutDown(1)
})
process.on('unhandledRejection', (reason) => {
  app.log.fatal({ err: reason }, 'unhandled rejection: shutting down')
  shutDown(1)
})

await app.listen({ port: config.port, host: config.host })
