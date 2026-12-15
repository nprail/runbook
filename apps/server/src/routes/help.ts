import { z } from 'zod'
import {
  CreateHelpBody,
  HelpQuery,
  HelpRequest,
  IdParams,
} from '@runbook/contract'
import type { Api } from '../app.ts'
import type { HelpRequestDoc } from '../db.ts'
import {
  adminActor,
  assertRunnerRole,
  requireAdmin,
  requireRunner,
  runnerActor,
} from '../lib/auth.ts'
import { oid, type AppContext } from '../lib/context.ts'
import { badRequest, forbidden, notFound } from '../lib/errors.ts'
import {
  ACTIVE_HELP,
  activeHelpForRun,
  helpOut,
  helpSummary,
} from '../lib/help.ts'
import { runChecklist } from '../lib/lifecycle.ts'
import { isRunReadOnly } from '../lib/views.ts'

/**
 * "Need help" (spec 4.3): a volunteer asks for a leader. It shows at the top of
 * Attention and is pushed to leaders' devices. One active request per run.
 */
export function helpRoutes(app: Api, ctx: AppContext) {
  const admin = requireAdmin(ctx)
  const runner = requireRunner(ctx)

  const publish = (h: HelpRequestDoc) =>
    ctx.bus.publish({
      type: 'help.changed',
      helpId: h._id.toHexString(),
      roleId: h.roleId.toHexString(),
    })
  const one = async (h: HelpRequestDoc) => (await helpOut(ctx, [h]))[0]!

  // ---------------- Volunteers ----------------

  app.post(
    '/runner/help',
    {
      schema: {
        tags: ['runner'],
        security: [{ device: [] }, { roleLink: [] }, { session: [] }],
        summary:
          'Ask a leader for help (optionally on a step). Repeating it updates the open request.',
        body: CreateHelpBody,
        response: { 200: HelpRequest },
      },
      preHandler: runner,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    },
    async (req) => {
      const run = await ctx.c.runs.findOne({
        _id: oid(req.body.runId),
        campusId: ctx.campusId,
      })
      if (!run) throw notFound('Run not found')
      assertRunnerRole(req.runner, run.roleId)
      const service = await ctx.c.services.findOne({ _id: run.serviceId })
      if (isRunReadOnly(run, service, ctx.now()))
        throw forbidden('This checklist is closed')
      const itemId = req.body.itemId ?? null
      if (itemId) {
        const role = (await ctx.c.roles.findOne({ _id: run.roleId }))!
        const { items } = await runChecklist(ctx, role, run, service)
        if (!items.some((i) => i.itemId === itemId))
          throw badRequest('Choose a step on this checklist')
      }
      const message = req.body.message?.trim() || null
      const now = ctx.now()

      const existing = await activeHelpForRun(ctx, run._id)
      if (existing) {
        await ctx.c.helpRequests.updateOne(
          { _id: existing._id },
          {
            $set: {
              itemId: itemId ?? existing.itemId,
              message: message ?? existing.message,
              updatedAt: now,
            },
          },
        )
        const updated = (await ctx.c.helpRequests.findOne({
          _id: existing._id,
        }))!
        publish(updated)
        return one(updated)
      }

      const r = req.runner!
      const doc: HelpRequestDoc = {
        ...ctx.base({}),
        serviceId: run.serviceId,
        runId: run._id,
        roleId: run.roleId,
        itemId,
        message,
        status: 'open',
        acknowledgedAt: null,
        acknowledgedBy: null,
        resolvedAt: null,
        resolvedBy: null,
        source: {
          kind: r.kind,
          id: r.device?._id ?? r.link?._id ?? r.user?._id ?? null,
        },
      }
      await ctx.c.helpRequests.insertOne(doc)
      await ctx.audit(runnerActor(req), 'help.create', {
        kind: 'help',
        id: doc._id,
      })
      publish(doc)
      const out = await one(doc)
      void ctx.notify({
        kind: 'help',
        title: `${out.roleName} needs help`,
        body: helpSummary(out) || 'Tap to see who needs you.',
        url: '/admin',
        tag: `help-${out.id}`,
      })
      return out
    },
  )

  app.post(
    '/runner/help/:id/cancel',
    {
      schema: {
        tags: ['runner'],
        security: [{ device: [] }, { roleLink: [] }, { session: [] }],
        summary: 'The volunteer no longer needs help',
        params: IdParams,
        response: { 200: HelpRequest },
      },
      preHandler: runner,
    },
    async (req) => {
      const h = await ctx.c.helpRequests.findOne({
        _id: oid(req.params.id),
        campusId: ctx.campusId,
      })
      if (!h) throw notFound('Help request not found')
      assertRunnerRole(req.runner, h.roleId)
      return resolve(h, 'volunteer')
    },
  )

  async function resolve(h: HelpRequestDoc, by: 'volunteer' | 'admin') {
    if (h.status === 'resolved') return one(h)
    const now = ctx.now()
    await ctx.c.helpRequests.updateOne(
      { _id: h._id },
      {
        $set: {
          status: 'resolved',
          resolvedAt: now,
          resolvedBy: by,
          updatedAt: now,
        },
      },
    )
    const updated = (await ctx.c.helpRequests.findOne({ _id: h._id }))!
    publish(updated)
    return one(updated)
  }

  // ---------------- Leaders ----------------

  app.get(
    '/help',
    {
      schema: {
        tags: ['help'],
        summary: 'Help requests (active by default, newest first)',
        querystring: HelpQuery,
        response: { 200: z.array(HelpRequest) },
      },
      preHandler: admin,
    },
    async (req) => {
      const docs = await ctx.c.helpRequests
        .find({
          campusId: ctx.campusId,
          ...(req.query.status === 'active'
            ? { status: { $in: [...ACTIVE_HELP] } }
            : {}),
        })
        .sort({ createdAt: -1 })
        .limit(200)
        .toArray()
      return helpOut(ctx, docs)
    },
  )

  async function getHelp(id: string) {
    const h = await ctx.c.helpRequests.findOne({
      _id: oid(id),
      campusId: ctx.campusId,
    })
    if (!h) throw notFound('Help request not found')
    return h
  }

  app.post(
    '/help/:id/acknowledge',
    {
      schema: {
        tags: ['help'],
        summary: 'Tell the volunteer a leader is on the way',
        params: IdParams,
        response: { 200: HelpRequest },
      },
      preHandler: admin,
    },
    async (req) => {
      const h = await getHelp(req.params.id)
      if (h.status === 'resolved')
        throw badRequest('This request is already done')
      const user = req.admin!.user
      const now = ctx.now()
      await ctx.c.helpRequests.updateOne(
        { _id: h._id },
        {
          $set: {
            status: 'acknowledged',
            acknowledgedAt: now,
            acknowledgedBy: { id: user._id, name: user.name },
            updatedAt: now,
          },
        },
      )
      await ctx.audit(adminActor(req), 'help.acknowledge', {
        kind: 'help',
        id: h._id,
      })
      const updated = (await ctx.c.helpRequests.findOne({ _id: h._id }))!
      publish(updated)
      return one(updated)
    },
  )

  app.post(
    '/help/:id/resolve',
    {
      schema: {
        tags: ['help'],
        summary: 'Mark a help request as handled',
        params: IdParams,
        response: { 200: HelpRequest },
      },
      preHandler: admin,
    },
    async (req) => {
      const h = await getHelp(req.params.id)
      await ctx.audit(adminActor(req), 'help.resolve', {
        kind: 'help',
        id: h._id,
      })
      return resolve(h, 'admin')
    },
  )
}
