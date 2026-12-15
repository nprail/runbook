import { z } from 'zod'
import {
  CreateScheduleRuleBody,
  CreateServiceBody,
  IdParams,
  Ok,
  PutExtraStepsBody,
  ScheduleRule,
  Service,
  ServiceList,
  ServiceListQuery,
  UpdateScheduleRuleBody,
  UpdateServiceBody,
} from '@runbook/contract'
import type { Api } from '../app.ts'
import type { ExtraStepDoc, ScheduleRuleDoc } from '../db.ts'
import { newItemId } from '../lib/crypto.ts'
import { adminActor, requireAdmin } from '../lib/auth.ts'
import { oid, type AppContext } from '../lib/context.ts'
import { badRequest, notFound } from '../lib/errors.ts'
import {
  closeService,
  computeStatus,
  createService,
  generateFromRules,
  reopen,
} from '../lib/lifecycle.ts'
import * as map from '../lib/map.ts'

export function serviceRoutes(app: Api, ctx: AppContext) {
  const admin = requireAdmin(ctx)
  const tags = ['services']

  async function out(id: import('mongodb').ObjectId) {
    const s = (await ctx.c.services.findOne({ _id: id }))!
    return map.service(
      s,
      computeStatus(s, await ctx.nowLocal(), ctx.now(), await ctx.settings()),
    )
  }
  async function getService(id: string) {
    const s = await ctx.c.services.findOne({
      _id: oid(id),
      campusId: ctx.campusId,
    })
    if (!s) throw notFound('Service not found')
    return s
  }

  app.get(
    '/services',
    {
      schema: {
        tags,
        summary: 'List services (floating local times)',
        querystring: ServiceListQuery,
        response: { 200: ServiceList },
      },
      preHandler: admin,
    },
    async (req) => {
      const settings = await ctx.settings()
      const nowLocal = await ctx.nowLocal()
      const now = ctx.now()
      const { scope, limit } = req.query
      const filter =
        scope === 'upcoming'
          ? { campusId: ctx.campusId, status: { $ne: 'closed' as const } }
          : scope === 'past'
            ? { campusId: ctx.campusId, status: 'closed' as const }
            : { campusId: ctx.campusId }
      const docs = await ctx.c.services
        .find(filter)
        .sort({ startLocal: scope === 'past' ? -1 : 1 })
        .limit(limit)
        .toArray()
      return {
        nowLocal,
        services: docs.map((s) =>
          map.service(s, computeStatus(s, nowLocal, now, settings)),
        ),
      }
    },
  )

  app.post(
    '/services',
    {
      schema: {
        tags,
        summary: 'Create a one-off service',
        body: CreateServiceBody,
        response: { 200: Service },
      },
      preHandler: admin,
    },
    async (req) => {
      const { name, startLocal, endLocal } = req.body
      if (endLocal && endLocal <= startLocal)
        throw badRequest('End must be after start')
      const doc = await createService(ctx, {
        name,
        startLocal,
        endLocal: endLocal ?? null,
      })
      await ctx.audit(
        adminActor(req),
        'service.create',
        { kind: 'service', id: doc._id },
        { startLocal },
      )
      return out(doc._id)
    },
  )

  app.patch(
    '/services/:id',
    {
      schema: {
        tags,
        summary: 'Edit a service',
        params: IdParams,
        body: UpdateServiceBody,
        response: { 200: Service },
      },
      preHandler: admin,
    },
    async (req) => {
      const s = await getService(req.params.id)
      const next = {
        ...s,
        ...req.body,
        endLocal:
          req.body.endLocal === undefined ? s.endLocal : req.body.endLocal,
      }
      if (next.endLocal && next.endLocal <= next.startLocal)
        throw badRequest('End must be after start')
      await ctx.c.services.updateOne(
        { _id: s._id },
        {
          $set: {
            name: next.name,
            startLocal: next.startLocal,
            endLocal: next.endLocal ?? null,
            updatedAt: ctx.now(),
          },
        },
      )
      ctx.bus.publish({
        type: 'service.changed',
        serviceId: s._id.toHexString(),
      })
      return out(s._id)
    },
  )

  app.put(
    '/services/:id/steps',
    {
      schema: {
        tags,
        summary:
          "Replace a service's one-off steps (extra steps for this service only, per role)",
        params: IdParams,
        body: PutExtraStepsBody,
        response: { 200: Service },
      },
      preHandler: admin,
    },
    async (req) => {
      const s = await getService(req.params.id)
      const status = computeStatus(
        s,
        await ctx.nowLocal(),
        ctx.now(),
        await ctx.settings(),
      )
      if (status === 'closed')
        throw badRequest('Reopen this service before changing its steps')
      const roleIds = [...new Set(req.body.steps.map((x) => x.roleId))]
      const known = await ctx.c.roles.countDocuments({
        campusId: ctx.campusId,
        _id: { $in: roleIds.map(oid) },
      })
      if (known !== roleIds.length) throw badRequest('Unknown role')
      const seen = new Set<string>()
      const order = new Map<string, number>()
      const steps: ExtraStepDoc[] = req.body.steps.map((x) => {
        let itemId = x.itemId ?? `x${newItemId()}`
        if (seen.has(itemId)) itemId = `x${newItemId()}`
        seen.add(itemId)
        const k = `${x.roleId}:${x.phase}`
        const n = order.get(k) ?? 0
        order.set(k, n + 1)
        return {
          itemId,
          roleId: oid(x.roleId),
          phase: x.phase,
          order: x.order ?? n,
          title: x.title.trim(),
          details: x.details?.trim() || null,
          required: x.required,
          dueOffsetMin: x.dueOffsetMin ?? null,
        }
      })
      await ctx.c.services.updateOne(
        { _id: s._id },
        { $set: { extraSteps: steps, updatedAt: ctx.now() } },
      )
      await ctx.audit(
        adminActor(req),
        'service.steps',
        { kind: 'service', id: s._id },
        { count: steps.length },
      )
      ctx.bus.publish({
        type: 'service.changed',
        serviceId: s._id.toHexString(),
      })
      return out(s._id)
    },
  )

  app.delete(
    '/services/:id',
    {
      schema: {
        tags,
        summary: 'Delete a service that has no activity',
        params: IdParams,
        response: { 200: Ok },
      },
      preHandler: admin,
    },
    async (req) => {
      const s = await getService(req.params.id)
      if (
        await ctx.c.runs.findOne({
          serviceId: s._id,
          firstActivityAt: { $ne: null },
        })
      )
        throw badRequest('This service has activity. Close it instead.')
      await ctx.c.runs.deleteMany({ serviceId: s._id })
      await ctx.c.services.deleteOne({ _id: s._id })
      await ctx.audit(adminActor(req), 'service.delete', {
        kind: 'service',
        id: s._id,
      })
      ctx.bus.publish({
        type: 'service.changed',
        serviceId: s._id.toHexString(),
      })
      return { ok: true as const }
    },
  )

  app.post(
    '/services/:id/close',
    {
      schema: {
        tags,
        summary: 'Close a service now',
        params: IdParams,
        response: { 200: Service },
      },
      preHandler: admin,
    },
    async (req) => {
      const s = await getService(req.params.id)
      await closeService(ctx, s, adminActor(req))
      return out(s._id)
    },
  )

  app.post(
    '/services/:id/reopen',
    {
      schema: {
        tags,
        summary: 'Reopen a closed service for the reopen window',
        params: IdParams,
        response: { 200: Service },
      },
      preHandler: admin,
    },
    async (req) => {
      const s = await getService(req.params.id)
      const status = computeStatus(
        s,
        await ctx.nowLocal(),
        ctx.now(),
        await ctx.settings(),
      )
      if (status !== 'closed')
        throw badRequest('Only closed services can be reopened')
      await reopen(ctx, s, adminActor(req))
      return out(s._id)
    },
  )

  app.post(
    '/runs/:id/reopen',
    {
      schema: {
        tags,
        summary: 'Reopen a single closed run',
        params: IdParams,
        response: { 200: Service },
      },
      preHandler: admin,
    },
    async (req) => {
      const run = await ctx.c.runs.findOne({
        _id: oid(req.params.id),
        campusId: ctx.campusId,
      })
      if (!run) throw notFound('Run not found')
      const s = (await ctx.c.services.findOne({ _id: run.serviceId }))!
      const status = computeStatus(
        s,
        await ctx.nowLocal(),
        ctx.now(),
        await ctx.settings(),
      )
      if (!run.closedAt && status !== 'closed')
        throw badRequest('This run is not closed')
      await reopen(ctx, s, adminActor(req), run._id)
      return out(s._id)
    },
  )

  // ---------------- Recurring rules ----------------

  app.get(
    '/schedule-rules',
    {
      schema: {
        tags,
        summary: 'Recurring service rules',
        response: { 200: z.array(ScheduleRule) },
      },
      preHandler: admin,
    },
    async () => {
      const rules = await ctx.c.scheduleRules
        .find({ campusId: ctx.campusId })
        .sort({ weekday: 1, startTime: 1 })
        .toArray()
      return rules.map(map.scheduleRule)
    },
  )

  app.post(
    '/schedule-rules',
    {
      schema: {
        tags,
        summary: 'Add a weekly rule (e.g. every Sunday 09:00)',
        body: CreateScheduleRuleBody,
        response: { 200: ScheduleRule },
      },
      preHandler: admin,
    },
    async (req) => {
      const settings = await ctx.settings()
      const doc: ScheduleRuleDoc = ctx.base({
        name: req.body.name,
        weekday: req.body.weekday,
        startTime: req.body.startTime,
        durationMin: req.body.durationMin ?? null,
        daysAhead: req.body.daysAhead ?? settings.createAheadDays,
        active: req.body.active ?? true,
      })
      await ctx.c.scheduleRules.insertOne(doc)
      await ctx.audit(adminActor(req), 'schedule.create', {
        kind: 'scheduleRule',
        id: doc._id,
      })
      await generateFromRules(ctx)
      return map.scheduleRule(doc)
    },
  )

  app.patch(
    '/schedule-rules/:id',
    {
      schema: {
        tags,
        summary: 'Edit a rule (future services only)',
        params: IdParams,
        body: UpdateScheduleRuleBody,
        response: { 200: ScheduleRule },
      },
      preHandler: admin,
    },
    async (req) => {
      const _id = oid(req.params.id)
      const rule = await ctx.c.scheduleRules.findOne({
        _id,
        campusId: ctx.campusId,
      })
      if (!rule) throw notFound('Rule not found')
      await ctx.c.scheduleRules.updateOne(
        { _id },
        { $set: { ...req.body, updatedAt: ctx.now() } },
      )
      await generateFromRules(ctx)
      return map.scheduleRule((await ctx.c.scheduleRules.findOne({ _id }))!)
    },
  )

  app.delete(
    '/schedule-rules/:id',
    {
      schema: {
        tags,
        summary:
          'Delete a rule; upcoming services it created with no activity are removed',
        params: IdParams,
        response: { 200: Ok },
      },
      preHandler: admin,
    },
    async (req) => {
      const _id = oid(req.params.id)
      await ctx.c.scheduleRules.deleteOne({ _id, campusId: ctx.campusId })
      const upcoming = await ctx.c.services
        .find({ scheduleRuleId: _id, status: 'upcoming' })
        .toArray()
      for (const s of upcoming) {
        if (
          await ctx.c.runs.findOne({
            serviceId: s._id,
            firstActivityAt: { $ne: null },
          })
        )
          continue
        await ctx.c.runs.deleteMany({ serviceId: s._id })
        await ctx.c.services.deleteOne({ _id: s._id })
      }
      await ctx.audit(adminActor(req), 'schedule.delete', {
        kind: 'scheduleRule',
        id: _id,
      })
      return { ok: true as const }
    },
  )
}
