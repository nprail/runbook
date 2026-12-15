import { API_VERSION, Me, ServerInfo, SetupBody } from '@runbook/contract'
import { DEFAULT_SETTINGS } from '@runbook/contract'
import type { Api } from '../app.ts'
import { VERSION } from '../config.ts'
import { createSession, isSecure } from '../lib/auth.ts'
import type { AppContext } from '../lib/context.ts'
import { hashPassword } from '../lib/crypto.ts'
import { conflict } from '../lib/errors.ts'
import * as map from '../lib/map.ts'

export function systemRoutes(app: Api, ctx: AppContext) {
  app.get(
    '/server-info',
    {
      schema: {
        tags: ['system'],
        summary: 'Public server identity and API compatibility',
        response: { 200: ServerInfo },
      },
    },
    async () => {
      const settings = await ctx.c.settings.findOne({ campusId: ctx.campusId })
      return {
        name: settings?.churchName ?? 'Runbook',
        product: 'runbook' as const,
        version: VERSION,
        apiVersion: API_VERSION,
        minApiVersion: 1,
        setupRequired:
          !settings || (await ctx.c.users.countDocuments({})) === 0,
        brandColor: settings?.brandColor ?? DEFAULT_SETTINGS.brandColor,
      }
    },
  )

  app.post(
    '/setup',
    {
      schema: {
        tags: ['system'],
        summary: 'First-run setup wizard: first admin and church identity',
        body: SetupBody,
        response: { 200: Me },
      },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      if ((await ctx.c.users.countDocuments({})) > 0)
        throw conflict('Setup has already been completed')
      const { churchName, timezone, publicUrl, admin } = req.body
      const now = ctx.now()
      await ctx.c.settings.updateOne(
        { campusId: ctx.campusId },
        {
          $set: {
            churchName,
            timezone,
            publicUrl: publicUrl.replace(/\/+$/, ''),
            updatedAt: now,
          },
          $setOnInsert: {
            ...DEFAULT_SETTINGS,
            campusId: ctx.campusId,
            createdAt: now,
          },
        },
        { upsert: true },
      )
      ctx.invalidateSettings()
      const user = ctx.base({
        name: admin.name,
        email: admin.email,
        passwordHash: await hashPassword(admin.password),
        mustChangePassword: false,
        disabledAt: null,
      })
      await ctx.c.users.insertOne(user)
      await ctx.audit(
        { kind: 'user', id: user._id, label: user.email },
        'setup.complete',
        { kind: 'campus', id: ctx.campusId },
      )
      const session = await createSession(ctx, reply, user, isSecure(req))
      return { user: map.user(user), csrfToken: session.csrfToken }
    },
  )

  app.get('/openapi.json', { schema: { hide: true } }, async () =>
    app.swagger(),
  )
}
