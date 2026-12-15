import {
  IdParams,
  Ok,
  PutRunItemBody,
  PutRunItemResult,
  Report,
  RunItemParams,
  RunnerCurrent,
  RunnerQuery,
  SetLastRoleBody,
  Station,
} from '@runbook/contract'
import type { ObjectId } from 'mongodb'
import type { Api } from '../app.ts'
import type { ReportDoc } from '../db.ts'
import {
  assertRunnerRole,
  requireRunner,
  runnerActor,
  runnerAllows,
} from '../lib/auth.ts'
import { oid, type AppContext } from '../lib/context.ts'
import { badRequest, forbidden, HttpError, notFound } from '../lib/errors.ts'
import { storeFile } from '../lib/files.ts'
import { runChecklist } from '../lib/lifecycle.ts'
import * as map from '../lib/map.ts'
import { readMultipart } from '../lib/multipart.ts'
import { reportsOut } from '../lib/reports.ts'
import { openSse } from '../lib/sse.ts'
import { buildRunnerCurrent, isRunReadOnly } from '../lib/views.ts'
import { sendStoredFile } from './files.ts'

export function runnerRoutes(app: Api, ctx: AppContext) {
  const runner = requireRunner(ctx)
  const tags = ['runner']
  const security: { [k: string]: string[] }[] = [
    { device: [] },
    { roleLink: [] },
    { session: [] },
  ]

  async function allowedRoles(req: {
    runner?: { roleIds: ObjectId[] | 'all' }
  }) {
    const ids = req.runner!.roleIds
    const filter =
      ids === 'all'
        ? { campusId: ctx.campusId, archived: false }
        : { _id: { $in: ids }, campusId: ctx.campusId, archived: false }
    const roles = await ctx.c.roles
      .find(filter)
      .sort({ order: 1, name: 1 })
      .toArray()
    // Keep a station's configured order when it has one.
    if (ids !== 'all')
      roles.sort(
        (a, b) =>
          ids.findIndex((i) => i.equals(a._id)) -
          ids.findIndex((i) => i.equals(b._id)),
      )
    return roles
  }

  app.get(
    '/runner/stations/me',
    {
      schema: {
        tags,
        security,
        summary:
          "The station's roles and last role (a role link returns its one role)",
        response: { 200: Station },
      },
      preHandler: runner,
    },
    async (req) => {
      const settings = await ctx.settings()
      const r = req.runner!
      const roles = await allowedRoles(req)
      return {
        kind: r.kind,
        name: r.kind === 'link' ? (roles[0]?.name ?? 'Role') : r.name,
        churchName: settings.churchName,
        roles: roles.map(map.runnerRole),
        lastRoleId:
          r.device?.lastRoleId?.toHexString() ??
          (roles.length === 1 ? roles[0]!._id.toHexString() : null),
        idleResetMin: settings.kioskIdleResetMin,
      }
    },
  )

  app.put(
    '/runner/stations/me/last-role',
    {
      schema: {
        tags,
        security,
        summary: 'Remember the last role used on this station',
        body: SetLastRoleBody,
        response: { 200: Ok },
      },
      preHandler: runner,
    },
    async (req) => {
      const roleId = oid(req.body.roleId)
      assertRunnerRole(req.runner, roleId)
      if (req.runner!.device)
        await ctx.c.devices.updateOne(
          { _id: req.runner!.device._id },
          { $set: { lastRoleId: roleId } },
        )
      return { ok: true as const }
    },
  )

  app.get(
    '/runner/current',
    {
      schema: {
        tags,
        security,
        summary:
          'Current or next service run for a role, with template, tips, training and nowLocal',
        querystring: RunnerQuery,
        response: { 200: RunnerCurrent },
      },
      preHandler: runner,
    },
    async (req) => {
      const roleId = oid(req.query.roleId)
      assertRunnerRole(req.runner, roleId)
      const role = await ctx.c.roles.findOne({
        _id: roleId,
        campusId: ctx.campusId,
        archived: false,
      })
      if (!role) throw notFound('Role not found')
      return buildRunnerCurrent(ctx, role)
    },
  )

  app.put(
    '/runner/runs/:runId/items/:itemId',
    {
      schema: {
        tags,
        security,
        summary:
          'Check or uncheck an item (idempotent; last write wins; the server sets timestamps)',
        params: RunItemParams,
        body: PutRunItemBody,
        response: { 200: PutRunItemResult },
      },
      preHandler: runner,
    },
    async (req) => {
      const run = await ctx.c.runs.findOne({
        _id: oid(req.params.runId),
        campusId: ctx.campusId,
      })
      if (!run) throw notFound('Run not found')
      assertRunnerRole(req.runner, run.roleId)
      const service = await ctx.c.services.findOne({ _id: run.serviceId })
      if (isRunReadOnly(run, service, ctx.now()))
        throw forbidden('This checklist is closed')
      const role = (await ctx.c.roles.findOne({ _id: run.roleId }))!
      const { items } = await runChecklist(ctx, role, run, service)
      const itemId = req.params.itemId
      if (!items.some((i) => i.itemId === itemId))
        throw notFound('Item not found on this checklist')

      const now = ctx.now()
      const { done, note } = req.body
      const path = `items.${itemId}` // itemId is [A-Za-z0-9_-] only (contract), safe as a field path
      await ctx.c.runs.updateOne({ _id: run._id }, [
        {
          $set: {
            [path]: {
              done,
              doneAt: done ? { $ifNull: [`$${path}.doneAt`, now] } : null,
              note:
                note === undefined
                  ? { $ifNull: [`$${path}.note`, null] }
                  : { $literal: note?.trim() || null },
              updatedAt: now,
              deviceId: req.runner!.device?._id ?? null,
            },
            firstActivityAt: { $ifNull: ['$firstActivityAt', now] },
            lastActivityAt: now,
            updatedAt: now,
          },
        },
      ])
      const updated = (await ctx.c.runs.findOne({ _id: run._id }))!
      const allDone = items.every((i) => updated.items[i.itemId]?.done)
      if (allDone !== !!updated.completedAt) {
        updated.completedAt = allDone ? now : null
        await ctx.c.runs.updateOne(
          { _id: run._id },
          { $set: { completedAt: updated.completedAt } },
        )
      }
      ctx.bus.publish({
        type: 'run.updated',
        runId: run._id.toHexString(),
        roleId: run.roleId.toHexString(),
        serviceId: run.serviceId.toHexString(),
      })
      return { run: map.run(updated, items) }
    },
  )

  app.post(
    '/runner/reports',
    {
      schema: {
        tags,
        security,
        summary:
          'Report a problem on an item (multipart: runId, itemId, text, optional photo)',
        consumes: ['multipart/form-data'],
        response: { 200: Report },
      },
      preHandler: runner,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (req) => {
      const settings = await ctx.settings()
      const maxBytes = settings.maxPhotoMb * 1_048_576
      const { fields, file } = await readMultipart(req, maxBytes * 3) // raw photos shrink after re-encoding
      if (!/^[a-f0-9]{24}$/.test(fields.runId ?? ''))
        throw badRequest('runId is required')
      const run = await ctx.c.runs.findOne({
        _id: oid(fields.runId!),
        campusId: ctx.campusId,
      })
      if (!run) throw notFound('Run not found')
      assertRunnerRole(req.runner, run.roleId)
      const role = (await ctx.c.roles.findOne({ _id: run.roleId }))!
      const service = await ctx.c.services.findOne({ _id: run.serviceId })
      const { items } = await runChecklist(ctx, role, run, service)
      const itemId = fields.itemId ?? ''
      if (!items.some((i) => i.itemId === itemId))
        throw badRequest('Choose an item on this checklist')
      const text = (fields.text ?? '').trim().slice(0, 2000) || null
      if (!text && !file)
        throw badRequest('Describe the problem or attach a photo')

      const photoIds: ObjectId[] = []
      if (file) {
        const link = req.runner!.link
        const stored = await storeFile(ctx, file, 'photo', maxBytes * 3)
        if (link) {
          const quota = settings.linkUploadQuotaMb * 1_048_576
          const res = await ctx.c.roleLinks.updateOne(
            { _id: link._id, uploadBytesUsed: { $lte: quota - stored.size } },
            { $inc: { uploadBytesUsed: stored.size } },
          )
          if (!res.modifiedCount) {
            await ctx.c.files.deleteOne({ _id: stored._id })
            throw new HttpError(
              413,
              'This link has used its upload allowance. Ask a leader to rotate it.',
            )
          }
        }
        photoIds.push(stored._id)
      }
      const r = req.runner!
      const doc: ReportDoc = ctx.base({
        serviceId: run.serviceId,
        runId: run._id,
        roleId: run.roleId,
        itemId,
        text,
        photoFileIds: photoIds,
        status: 'open' as const,
        resolvedAt: null,
        resolution: null,
        tipId: null,
        source: {
          kind: r.kind,
          id: r.device?._id ?? r.link?._id ?? r.user?._id ?? null,
        },
      })
      await ctx.c.reports.insertOne(doc)
      await ctx.audit(runnerActor(req), 'report.create', {
        kind: 'report',
        id: doc._id,
      })
      ctx.bus.publish({
        type: 'report.changed',
        reportId: doc._id.toHexString(),
        roleId: run.roleId.toHexString(),
      })
      const out = (await reportsOut(ctx, [doc]))[0]!
      void ctx.notify({
        kind: 'report',
        title: `Report from ${out.roleName}`,
        body: `${out.itemTitle}: ${out.text ?? 'Photo attached'}`,
        url: `/admin/reports?id=${out.id}`,
        tag: `report-${out.id}`,
      })
      return out
    },
  )

  app.get(
    '/runner/files/:id',
    {
      schema: {
        tags,
        security,
        summary: 'Download a training file attached to one of your roles',
        params: IdParams,
      },
      preHandler: runner,
    },
    async (req, reply) => {
      const fileId = oid(req.params.id)
      const f = await ctx.c.files.findOne({
        _id: fileId,
        campusId: ctx.campusId,
        kind: 'training',
      })
      if (!f) throw notFound('File not found')
      const trainings = await ctx.c.training.find({ fileId }).toArray()
      const ok = trainings.some((t) =>
        t.attachments.some((a) => runnerAllows(req.runner!, a.roleId)),
      )
      if (!ok) throw notFound('File not found')
      return sendStoredFile(ctx, reply, f)
    },
  )

  app.get(
    '/runner/events',
    {
      schema: {
        tags,
        security,
        summary:
          "SSE stream of changes for this credential's roles (text/event-stream)",
      },
      preHandler: runner,
      config: { rateLimit: false },
    },
    async (req, reply) => {
      const r = req.runner!
      const deviceId = r.device?._id.toHexString()
      openSse(req, reply, ctx, (e) => {
        switch (e.type) {
          case 'run.updated':
          case 'template.published':
          case 'report.changed':
          case 'help.changed':
            return runnerAllows(r, oid(e.roleId))
          case 'station.changed':
            return !!deviceId && e.deviceId === deviceId
          case 'service.changed':
          case 'training.changed':
          case 'settings.changed':
          case 'roles.changed':
            return true
        }
      })
    },
  )
}
