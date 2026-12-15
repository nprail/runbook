import {
  Ok,
  PushConfig,
  PushDeviceLookup,
  PushEndpointBody,
  PushTestResult,
  SavePushBody,
} from '@runbook/contract'
import type { Api } from '../app.ts'
import type { PushSubscriptionDoc } from '../db.ts'
import { requireAdmin } from '../lib/auth.ts'
import type { AppContext } from '../lib/context.ts'
import { HttpError, notFound } from '../lib/errors.ts'

/** Leaders turn notifications on per device (spec: web push). */
export function pushRoutes(app: Api, ctx: AppContext) {
  const admin = requireAdmin(ctx)
  const tags = ['push']
  const push = () => {
    if (!ctx.push)
      throw new HttpError(503, 'Notifications are not available on this server')
    return ctx.push
  }
  const device = (s: PushSubscriptionDoc) => ({
    endpoint: s.endpoint,
    prefs: s.prefs,
    label: s.label,
    createdAt: s.createdAt.toISOString(),
    lastSuccessAt: s.lastSuccessAt?.toISOString() ?? null,
  })

  app.get(
    '/push/config',
    {
      schema: {
        tags,
        summary: "The server's public VAPID key, for PushManager.subscribe",
        response: { 200: PushConfig },
      },
      preHandler: admin,
    },
    async () => ({ publicKey: push().keys.publicKey }),
  )

  app.post(
    '/push/subscriptions',
    {
      schema: {
        tags,
        summary:
          "Save this device's push subscription and what it should be told",
        body: SavePushBody,
        response: { 200: PushDeviceLookup },
      },
      preHandler: admin,
    },
    async (req) => {
      push()
      const { subscription, prefs, label } = req.body
      const now = ctx.now()
      await ctx.c.pushSubscriptions.updateOne(
        { endpoint: subscription.endpoint },
        {
          $set: {
            campusId: ctx.campusId,
            userId: req.admin!.user._id,
            keys: subscription.keys,
            prefs,
            label: label?.trim() || 'This device',
            updatedAt: now,
            failures: 0,
          },
          $setOnInsert: { createdAt: now, lastSuccessAt: null },
        },
        { upsert: true },
      )
      const s = (await ctx.c.pushSubscriptions.findOne({
        endpoint: subscription.endpoint,
      }))!
      return { device: device(s) }
    },
  )

  app.post(
    '/push/subscriptions/lookup',
    {
      schema: {
        tags,
        summary: "This device's saved choices (by its push endpoint)",
        body: PushEndpointBody,
        response: { 200: PushDeviceLookup },
      },
      preHandler: admin,
    },
    async (req) => {
      const s = await ctx.c.pushSubscriptions.findOne({
        endpoint: req.body.endpoint,
        campusId: ctx.campusId,
      })
      return { device: s ? device(s) : null }
    },
  )

  app.post(
    '/push/subscriptions/remove',
    {
      schema: {
        tags,
        summary: 'Stop notifications on this device',
        body: PushEndpointBody,
        response: { 200: Ok },
      },
      preHandler: admin,
    },
    async (req) => {
      await ctx.c.pushSubscriptions.deleteOne({
        endpoint: req.body.endpoint,
        campusId: ctx.campusId,
      })
      return { ok: true as const }
    },
  )

  app.post(
    '/push/test',
    {
      schema: {
        tags,
        summary: 'Send a test notification to this device',
        body: PushEndpointBody,
        response: { 200: PushTestResult },
      },
      preHandler: admin,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req) => {
      const s = await ctx.c.pushSubscriptions.findOne({
        endpoint: req.body.endpoint,
        campusId: ctx.campusId,
      })
      if (!s) throw notFound('Turn notifications on for this device first')
      const delivered = await push().send(s, {
        kind: 'help',
        title: 'Notifications are on',
        body: 'This device will be told when a volunteer needs you.',
        url: '/admin/settings',
        tag: 'test',
      })
      return { delivered }
    },
  )
}
