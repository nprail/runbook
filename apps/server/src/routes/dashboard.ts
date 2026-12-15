import { DashboardLive, Recap, RecapQuery } from '@runbook/contract'
import type { Api } from '../app.ts'
import { requireAdmin } from '../lib/auth.ts'
import { oid, type AppContext } from '../lib/context.ts'
import { openSse } from '../lib/sse.ts'
import { buildDashboard, buildRecap } from '../lib/views.ts'

export function dashboardRoutes(app: Api, ctx: AppContext) {
  const admin = requireAdmin(ctx)
  const tags = ['dashboard']

  app.get(
    '/dashboard/live',
    {
      schema: {
        tags,
        summary: 'Live progress of the current service',
        response: { 200: DashboardLive },
      },
      preHandler: admin,
    },
    async () => buildDashboard(ctx),
  )

  app.get(
    '/dashboard/review',
    {
      schema: {
        tags,
        summary: 'Recap of the previous service day (or a given service)',
        querystring: RecapQuery,
        response: { 200: Recap },
      },
      preHandler: admin,
    },
    async (req) =>
      buildRecap(
        ctx,
        req.query.serviceId ? oid(req.query.serviceId) : undefined,
      ),
  )

  app.get(
    '/events',
    {
      schema: {
        tags,
        summary: 'Admin SSE stream of every change (text/event-stream)',
      },
      preHandler: admin,
      config: { rateLimit: false },
    },
    async (req, reply) => openSse(req, reply, ctx, () => true),
  )
}
