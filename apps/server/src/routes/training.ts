import { z } from 'zod'
import {
  IdParams,
  Ok,
  Training,
  TrainingInput,
  TrainingQuery,
  UpdateTrainingBody,
} from '@runbook/contract'
import type { Filter, ObjectId } from 'mongodb'
import type { Api } from '../app.ts'
import type { TrainingDoc } from '../db.ts'
import { adminActor, requireAdmin } from '../lib/auth.ts'
import { oid, type AppContext } from '../lib/context.ts'
import { badRequest, notFound } from '../lib/errors.ts'
import * as map from '../lib/map.ts'

export function trainingRoutes(app: Api, ctx: AppContext) {
  const admin = requireAdmin(ctx)
  const tags = ['training']

  async function out(docs: TrainingDoc[]) {
    const ids = docs.map((d) => d.fileId).filter((x): x is ObjectId => !!x)
    const files = ids.length
      ? await ctx.c.files.find({ _id: { $in: ids } }).toArray()
      : []
    return docs.map((d) =>
      map.training(
        d,
        files.find((f) => d.fileId && f._id.equals(d.fileId))?.name ?? null,
      ),
    )
  }

  function validate(t: {
    type: string
    url?: string | null
    fileId?: string | null
    body?: string | null
  }) {
    if (t.type === 'video' && !t.url && !t.fileId)
      throw badRequest('A video needs a link or an uploaded file')
    if (t.type === 'file' && !t.fileId) throw badRequest('Upload a file first')
    if (t.type === 'markdown' && !t.body?.trim())
      throw badRequest('Write the guide text')
  }

  app.get(
    '/training',
    {
      schema: {
        tags,
        summary: 'Training library',
        querystring: TrainingQuery,
        response: { 200: z.array(Training) },
      },
      preHandler: admin,
    },
    async (req) => {
      const filter: Filter<TrainingDoc> = { campusId: ctx.campusId }
      if (req.query.roleId) filter['attachments.roleId'] = oid(req.query.roleId)
      return out(await ctx.c.training.find(filter).sort({ title: 1 }).toArray())
    },
  )

  app.post(
    '/training',
    {
      schema: {
        tags,
        summary: 'Add training (video, file or markdown guide)',
        body: TrainingInput,
        response: { 200: Training },
      },
      preHandler: admin,
    },
    async (req) => {
      validate(req.body)
      const doc: TrainingDoc = ctx.base({
        type: req.body.type,
        title: req.body.title,
        url: req.body.url ?? null,
        fileId: req.body.fileId ? oid(req.body.fileId) : null,
        body: req.body.body ?? null,
        attachments: (req.body.attachments ?? []).map((a) => ({
          roleId: oid(a.roleId),
          itemId: a.itemId,
        })),
      })
      await ctx.c.training.insertOne(doc)
      await ctx.audit(adminActor(req), 'training.create', {
        kind: 'training',
        id: doc._id,
      })
      ctx.bus.publish({ type: 'training.changed' })
      return (await out([doc]))[0]!
    },
  )

  app.patch(
    '/training/:id',
    {
      schema: {
        tags,
        summary: 'Edit training or what it is attached to',
        params: IdParams,
        body: UpdateTrainingBody,
        response: { 200: Training },
      },
      preHandler: admin,
    },
    async (req) => {
      const _id = oid(req.params.id)
      const existing = await ctx.c.training.findOne({
        _id,
        campusId: ctx.campusId,
      })
      if (!existing) throw notFound('Training not found')
      const b = req.body
      const next = {
        type: b.type ?? existing.type,
        title: b.title ?? existing.title,
        url: b.url === undefined ? existing.url : b.url,
        fileId:
          b.fileId === undefined
            ? existing.fileId
            : b.fileId
              ? oid(b.fileId)
              : null,
        body: b.body === undefined ? existing.body : b.body,
        attachments: b.attachments
          ? b.attachments.map((a) => ({
              roleId: oid(a.roleId),
              itemId: a.itemId,
            }))
          : existing.attachments,
      }
      validate({ ...next, fileId: next.fileId?.toHexString() ?? null })
      await ctx.c.training.updateOne(
        { _id },
        { $set: { ...next, updatedAt: ctx.now() } },
      )
      ctx.bus.publish({ type: 'training.changed' })
      return (await out([(await ctx.c.training.findOne({ _id }))!]))[0]!
    },
  )

  app.delete(
    '/training/:id',
    {
      schema: {
        tags,
        summary: 'Delete training',
        params: IdParams,
        response: { 200: Ok },
      },
      preHandler: admin,
    },
    async (req) => {
      const _id = oid(req.params.id)
      const res = await ctx.c.training.deleteOne({
        _id,
        campusId: ctx.campusId,
      })
      if (!res.deletedCount) throw notFound('Training not found')
      await ctx.audit(adminActor(req), 'training.delete', {
        kind: 'training',
        id: _id,
      })
      ctx.bus.publish({ type: 'training.changed' })
      return { ok: true as const }
    },
  )
}
