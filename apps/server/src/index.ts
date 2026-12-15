import { buildApp } from './app.ts'
import { loadBootConfig } from './config.ts'
import { connect, ensureIndexes } from './db.ts'
import { AppContext, ensureCampus } from './lib/context.ts'
import { startScheduler } from './lib/lifecycle.ts'
import { startPush } from './lib/push.ts'
import { loadSecrets } from './lib/secrets.ts'

const config = loadBootConfig()
const database = await connect(config.mongoUrl)
await ensureIndexes(database.c)
const campusId = await ensureCampus(database.c)
const secrets = await loadSecrets(config.dataDir)
const ctx = new AppContext(database, campusId, config.dataDir)
const app = await buildApp({
  ctx,
  cookieSecret: secrets.cookieSecret,
  webDir: config.webDir,
})
const stopScheduler = startScheduler(ctx, app.log)
const { stop: stopPush } = await startPush(ctx, app.log)

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down')
  stopScheduler()
  stopPush()
  await app.close()
  await database.client.close()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))

await app.listen({ port: config.port, host: config.host })
