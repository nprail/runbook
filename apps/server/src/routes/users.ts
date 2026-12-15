import { z } from 'zod'
import {
  CreateUserBody,
  IdParams,
  Ok,
  UpdateUserBody,
  User,
} from '@runbook/contract'
import type { Api } from '../app.ts'
import { adminActor, requireAdmin } from '../lib/auth.ts'
import { oid, type AppContext } from '../lib/context.ts'
import { hashPassword } from '../lib/crypto.ts'
import { badRequest, conflict, notFound } from '../lib/errors.ts'
import * as map from '../lib/map.ts'

export function userRoutes(app: Api, ctx: AppContext) {
  const admin = requireAdmin(ctx)
  const tags = ['users']

  async function activeAdminCount() {
    return ctx.c.users.countDocuments({ disabledAt: null })
  }

  app.get(
    '/users',
    {
      schema: {
        tags,
        summary: 'List admins',
        response: { 200: z.array(User) },
      },
      preHandler: admin,
    },
    async () => {
      const users = await ctx.c.users.find({}).sort({ createdAt: 1 }).toArray()
      return users.map(map.user)
    },
  )

  app.post(
    '/users',
    {
      schema: {
        tags,
        summary: 'Add an admin with a temporary password',
        body: CreateUserBody,
        response: { 200: User },
      },
      preHandler: admin,
    },
    async (req) => {
      if (await ctx.c.users.findOne({ email: req.body.email }))
        throw conflict('An admin with that email already exists')
      const doc = ctx.base({
        name: req.body.name,
        email: req.body.email,
        passwordHash: await hashPassword(req.body.tempPassword),
        mustChangePassword: true,
        disabledAt: null,
      })
      await ctx.c.users.insertOne(doc)
      await ctx.audit(
        adminActor(req),
        'user.create',
        { kind: 'user', id: doc._id },
        { email: doc.email },
      )
      return map.user(doc)
    },
  )

  app.patch(
    '/users/:id',
    {
      schema: {
        tags,
        summary: 'Rename, disable/enable, or reset password',
        params: IdParams,
        body: UpdateUserBody,
        response: { 200: User },
      },
      preHandler: admin,
    },
    async (req) => {
      const _id = oid(req.params.id)
      const target = await ctx.c.users.findOne({ _id })
      if (!target) throw notFound('Admin not found')
      const set: Record<string, unknown> = { updatedAt: ctx.now() }
      if (req.body.name !== undefined) set.name = req.body.name
      if (req.body.disabled !== undefined) {
        if (req.body.disabled && !target.disabledAt) {
          if (target._id.equals(req.admin!.user._id))
            throw badRequest('You cannot disable yourself')
          if ((await activeAdminCount()) <= 1)
            throw badRequest('The last active admin cannot be disabled')
          set.disabledAt = ctx.now()
        } else if (!req.body.disabled) {
          set.disabledAt = null
        }
      }
      if (req.body.tempPassword !== undefined) {
        set.passwordHash = await hashPassword(req.body.tempPassword)
        set.mustChangePassword = !target._id.equals(req.admin!.user._id)
      }
      await ctx.c.users.updateOne({ _id }, { $set: set })
      if (set.disabledAt || set.passwordHash)
        await ctx.c.sessions.deleteMany({
          userId: _id,
          _id: { $ne: req.admin!.session._id },
        })
      await ctx.audit(
        adminActor(req),
        'user.update',
        { kind: 'user', id: _id },
        {
          name: req.body.name,
          disabled: req.body.disabled,
          passwordReset: req.body.tempPassword !== undefined,
        },
      )
      return map.user((await ctx.c.users.findOne({ _id }))!)
    },
  )

  app.delete(
    '/users/:id',
    {
      schema: {
        tags,
        summary: 'Delete an admin',
        params: IdParams,
        response: { 200: Ok },
      },
      preHandler: admin,
    },
    async (req) => {
      const _id = oid(req.params.id)
      const target = await ctx.c.users.findOne({ _id })
      if (!target) throw notFound('Admin not found')
      if (target._id.equals(req.admin!.user._id))
        throw badRequest('You cannot delete yourself')
      if (!target.disabledAt && (await activeAdminCount()) <= 1)
        throw badRequest('The last active admin cannot be deleted')
      await ctx.c.users.deleteOne({ _id })
      await ctx.c.sessions.deleteMany({ userId: _id })
      await ctx.audit(
        adminActor(req),
        'user.delete',
        { kind: 'user', id: _id },
        { email: target.email },
      )
      return { ok: true as const }
    },
  )
}
