import { buildApp } from './app.js'
import { config } from './config.js'

const app = await buildApp(config)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'arrêt en cours')
    void app.close().then(() => process.exit(0))
  })
}

await app.listen({ port: config.port, host: config.host })
