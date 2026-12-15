import {
  IdParams,
  Report,
  ReportList,
  ReportQuery,
  ResolveReportBody,
  UpdateReportBody,
} from '@runbook/contract'
import type { Filter } from 'mongodb'
import type { Api } from '../app.ts'
import type { ReportDoc } from '../db.ts'
import { adminActor, requireAdmin } from '../lib/auth.ts'
import { oid, type AppContext } from '../lib/context.ts'
import { badRequest, notFound } from '../lib/errors.ts'
import { reportsOut } from '../lib/reports.ts'

export function reportRoutes(app: Api, ctx: AppContext) {
  const admin = requireAdmin(ctx)
  const tags = ['reports']

  async function getReport(id: string) {
    const r = await ctx.c.reports.findOne({
      _id: oid(id),
      campusId: ctx.campusId,
    })
    if (!r) throw notFound('Report not found')
    return r
  }

  app.get(
    '/reports',
    {
      schema: {
        tags,
        summary: 'Report inbox',
        querystring: ReportQuery,
        response: { 200: ReportList },
      },
      preHandler: admin,
    },
    async (req) => {
      const { status, serviceId, roleId } = req.query
      const filter: Filter<ReportDoc> = { campusId: ctx.campusId }
      if (status === 'active') filter.status = { $in: ['open', 'acknowledged'] }
      else if (status !== 'all') filter.status = status
      if (serviceId) filter.serviceId = oid(serviceId)
      if (roleId) filter.roleId = oid(roleId)
      const docs = await ctx.c.reports
        .find(filter)
        .sort({ createdAt: -1 })
        .limit(500)
        .toArray()
      const [active, resolved] = await Promise.all([
        ctx.c.reports.countDocuments({
          campusId: ctx.campusId,
          status: { $in: ['open', 'acknowledged'] },
        }),
        ctx.c.reports.countDocuments({
          campusId: ctx.campusId,
          status: 'resolved',
        }),
      ])
      return {
        reports: await reportsOut(ctx, docs),
        counts: { active, resolved },
      }
    },
  )

  app.patch(
    '/reports/:id',
    {
      schema: {
        tags,
        summary: 'Acknowledge (or reopen) a report',
        params: IdParams,
        body: UpdateReportBody,
        response: { 200: Report },
      },
      preHandler: admin,
    },
    async (req) => {
      const r = await getReport(req.params.id)
      await ctx.c.reports.updateOne(
        { _id: r._id },
        {
          $set: {
            status: req.body.status,
            resolvedAt: null,
            updatedAt: ctx.now(),
          },
        },
      )
      ctx.bus.publish({
        type: 'report.changed',
        reportId: r._id.toHexString(),
        roleId: r.roleId.toHexString(),
      })
      return (
        await reportsOut(ctx, [(await ctx.c.reports.findOne({ _id: r._id }))!])
      )[0]!
    },
  )

  app.post(
    '/reports/:id/resolve',
    {
      schema: {
        tags,
        summary: 'Resolve a report, optionally saving it as a Tip on the item',
        params: IdParams,
        body: ResolveReportBody,
        response: { 200: Report },
      },
      preHandler: admin,
    },
    async (req) => {
      const r = await getReport(req.params.id)
      if (r.status === 'resolved')
        throw badRequest('This report is already resolved')
      const now = ctx.now()
      let tipId = null
      if (req.body.saveAsTip) {
        const text = (req.body.tipText ?? req.body.resolution ?? '').trim()
        if (!text)
          throw badRequest(
            'Write the tip text or a resolution note to save as a Tip',
          )
        const tip = ctx.base({
          roleId: r.roleId,
          itemId: r.itemId,
          text,
          sourceReportId: r._id,
          archived: false,
        })
        await ctx.c.tips.insertOne(tip)
        tipId = tip._id
      }
      await ctx.c.reports.updateOne(
        { _id: r._id },
        {
          $set: {
            status: 'resolved',
            resolvedAt: now,
            resolution: req.body.resolution?.trim() || null,
            tipId,
            updatedAt: now,
          },
        },
      )
      await ctx.audit(
        adminActor(req),
        'report.resolve',
        { kind: 'report', id: r._id },
        { savedAsTip: !!tipId },
      )
      ctx.bus.publish({
        type: 'report.changed',
        reportId: r._id.toHexString(),
        roleId: r.roleId.toHexString(),
      })
      return (
        await reportsOut(ctx, [(await ctx.c.reports.findOne({ _id: r._id }))!])
      )[0]!
    },
  )
}
