import { z } from 'zod'
import {
  CreateTipBody,
  IdParams,
  Ok,
  Tip,
  TipQuery,
  UpdateTipBody,
} from '@runbook/contract'
import type { Filter } from 'mongodb'
import type { Api } from '../app.ts'
import type { TipDoc } from '../db.ts'
import { adminActor, requireAdmin } from '../lib/auth.ts'
import { oid, type AppContext } from '../lib/context.ts'
import { notFound } from '../lib/errors.ts'
import * as map from '../lib/map.ts'

export function tipRoutes(app: Api, ctx: AppContext) {
  const admin = requireAdmin(ctx)
  const tags = ['tips']
  const changed = (roleId: string) =>
    ctx.bus.publish({ type: 'template.published', roleId })

  app.get(
    '/tips',
    {
      schema: {
        tags,
        summary: 'Tips by role and item',
        querystring: TipQuery,
        response: { 200: z.array(Tip) },
      },
      preHandler: admin,
    },
    async (req) => {
      const filter: Filter<TipDoc> = { campusId: ctx.campusId, archived: false }
      if (req.query.roleId) filter.roleId = oid(req.query.roleId)
      if (req.query.itemId) filter.itemId = req.query.itemId
      return (
        await ctx.c.tips.find(filter).sort({ createdAt: -1 }).toArray()
      ).map(map.tip)
    },
  )

  app.post(
    '/tips',
    {
      schema: {
        tags,
        summary: 'Add a tip to an item',
        body: CreateTipBody,
        response: { 200: Tip },
      },
      preHandler: admin,
    },
    async (req) => {
      const role = await ctx.c.roles.findOne({
        _id: oid(req.body.roleId),
        campusId: ctx.campusId,
      })
      if (!role) throw notFound('Role not found')
      const doc = ctx.base({
        roleId: role._id,
        itemId: req.body.itemId,
        text: req.body.text.trim(),
        sourceReportId: null,
        archived: false,
      })
      await ctx.c.tips.insertOne(doc)
      await ctx.audit(adminActor(req), 'tip.create', {
        kind: 'tip',
        id: doc._id,
      })
      changed(req.body.roleId)
      return map.tip(doc)
    },
  )

  app.patch(
    '/tips/:id',
    {
      schema: {
        tags,
        summary: 'Edit or archive a tip',
        params: IdParams,
        body: UpdateTipBody,
        response: { 200: Tip },
      },
      preHandler: admin,
    },
    async (req) => {
      const _id = oid(req.params.id)
      const tip = await ctx.c.tips.findOne({ _id, campusId: ctx.campusId })
      if (!tip) throw notFound('Tip not found')
      await ctx.c.tips.updateOne(
        { _id },
        { $set: { ...req.body, updatedAt: ctx.now() } },
      )
      changed(tip.roleId.toHexString())
      return map.tip((await ctx.c.tips.findOne({ _id }))!)
    },
  )

  app.delete(
    '/tips/:id',
    {
      schema: {
        tags,
        summary: 'Delete a tip',
        params: IdParams,
        response: { 200: Ok },
      },
      preHandler: admin,
    },
    async (req) => {
      const _id = oid(req.params.id)
      const tip = await ctx.c.tips.findOne({ _id, campusId: ctx.campusId })
      if (!tip) throw notFound('Tip not found')
      await ctx.c.tips.deleteOne({ _id })
      changed(tip.roleId.toHexString())
      return { ok: true as const }
    },
  )
}
