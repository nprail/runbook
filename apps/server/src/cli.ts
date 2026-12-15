/**
 * Admin CLI. In Docker: `docker compose exec runbook node cli <command>`.
 *   reset-password <email>   Set a new temporary password (no email in v1, spec 9)
 *   seed-demo                Load demo data into an empty install
 */
import { randomBytes } from 'node:crypto'
import { loadBootConfig } from './config.ts'
import { connect, ensureIndexes } from './db.ts'
import { AppContext, ensureCampus } from './lib/context.ts'
import { hashPassword } from './lib/crypto.ts'
import { seedDemo } from './lib/seed.ts'

const [cmd, ...args] = process.argv.slice(2)
const usage = 'Usage: node cli reset-password <email> | node cli seed-demo'

if (!cmd || cmd === '--help' || cmd === '-h') {
  console.log(usage)
  process.exit(cmd ? 0 : 1)
}

const config = loadBootConfig()
const database = await connect(config.mongoUrl)
try {
  await ensureIndexes(database.c)
  const ctx = new AppContext(
    database,
    await ensureCampus(database.c),
    config.dataDir,
  )
  if (cmd === 'reset-password') {
    const email = args[0]?.toLowerCase().trim()
    if (!email) throw new Error(usage)
    const user = await database.c.users.findOne({ email })
    if (!user) throw new Error(`No admin with email ${email}`)
    const temp = randomBytes(9).toString('base64url')
    await database.c.users.updateOne(
      { _id: user._id },
      {
        $set: {
          passwordHash: await hashPassword(temp),
          mustChangePassword: true,
          disabledAt: null,
          updatedAt: new Date(),
        },
      },
    )
    await database.c.sessions.deleteMany({ userId: user._id })
    await ctx.audit(
      { kind: 'cli', id: null, label: 'cli' },
      'user.password_reset',
      { kind: 'user', id: user._id },
    )
    console.log(
      `Temporary password for ${email}: ${temp}\nThey must choose a new password at next sign-in.`,
    )
  } else if (cmd === 'seed-demo') {
    const r = await seedDemo(ctx, { publicUrl: process.env.PUBLIC_URL })
    console.log(`Demo data loaded. Sign in as ${r.email} / ${r.password}`)
    for (const [role, slug] of Object.entries(r.roleLinks))
      console.log(`  ${role}: /r/${slug}`)
  } else {
    throw new Error(`Unknown command "${cmd}". ${usage}`)
  }
} catch (err) {
  console.error((err as Error).message)
  process.exitCode = 1
} finally {
  await database.client.close()
}
