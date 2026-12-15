import { Settings, UpdateSettingsBody } from '@runbook/contract'
import type { Api } from '../app.ts'
import { adminActor, requireAdmin } from '../lib/auth.ts'
import type { AppContext } from '../lib/context.ts'

export function settingsRoutes(app: Api, ctx: AppContext) {
  const tags = ['settings']
  app.get(
    '/settings',
    {
      schema: {
        tags,
        summary: 'All UI-managed settings',
        response: { 200: Settings },
      },
      preHandler: requireAdmin(ctx),
    },
    async () => ctx.settings(),
  )

  app.patch(
    '/settings',
    {
      schema: {
        tags,
        summary: 'Update settings',
        body: UpdateSettingsBody,
        response: { 200: Settings },
      },
      preHandler: requireAdmin(ctx),
    },
    async (req) => {
      const body = { ...req.body }
      if (body.publicUrl) body.publicUrl = body.publicUrl.replace(/\/+$/, '')
      await ctx.c.settings.updateOne(
        { campusId: ctx.campusId },
        { $set: { ...body, updatedAt: ctx.now() } },
      )
      ctx.invalidateSettings()
      await ctx.audit(
        adminActor(req),
        'settings.update',
        { kind: 'settings', id: null },
        { keys: Object.keys(body) },
      )
      ctx.bus.publish({ type: 'settings.changed' })
      return ctx.settings()
    },
  )
}
