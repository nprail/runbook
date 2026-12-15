/**
 * Server for Playwright: in-memory MongoDB, demo data, and the built web app.
 * Writes the demo credentials and role links to e2e/.seed.json for the tests.
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { buildApp } from '../src/app.ts'
import { connect, ensureIndexes } from '../src/db.ts'
import { AppContext, ensureCampus } from '../src/lib/context.ts'
import { startPush } from '../src/lib/push.ts'
import { seedDemo } from '../src/lib/seed.ts'

const port = Number(process.env.PORT ?? 4173)
const webDir = resolve(import.meta.dirname, '../../web/dist')
const mongo = await MongoMemoryServer.create()
const database = await connect(mongo.getUri('runbook'))
await ensureIndexes(database.c)
const dataDir = mkdtempSync(join(tmpdir(), 'runbook-e2e-'))
const ctx = new AppContext(database, await ensureCampus(database.c), dataDir)
const seed = await seedDemo(ctx, {
  publicUrl: `http://127.0.0.1:${port}`,
  timezone: 'America/New_York',
})
writeFileSync(
  resolve(import.meta.dirname, '../../web/e2e/.seed.json'),
  JSON.stringify(seed, null, 2),
)

await startPush(ctx, console)
const app = await buildApp({
  ctx,
  cookieSecret: 'e2e-cookie-secret-e2e-cookie-secret-0000',
  webDir,
  logger: false,
})
await app.listen({ port, host: '127.0.0.1' })
console.log(`e2e server on http://127.0.0.1:${port}`)

const stop = async () => {
  await app.close()
  await database.client.close()
  await mongo.stop()
  process.exit(0)
}
process.on('SIGTERM', () => void stop())
process.on('SIGINT', () => void stop())
