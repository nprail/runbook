import { ChangePasswordBody, LoginBody, Me, Ok } from '@runbook/contract'
import type { Api } from '../app.ts'
import {
  createSession,
  isSecure,
  readSession,
  requireAdmin,
  SESSION_COOKIE,
} from '../lib/auth.ts'
import type { AppContext } from '../lib/context.ts'
import { hashPassword, verifyPassword } from '../lib/crypto.ts'
import { badRequest, unauthorized } from '../lib/errors.ts'
import * as map from '../lib/map.ts'

// A real hash so unknown emails take as long as wrong passwords.
let dummyHash: Promise<string> | null = null

export function authRoutes(app: Api, ctx: AppContext) {
  app.post(
    '/auth/login',
    {
      schema: {
        tags: ['auth'],
        summary: 'Admin sign-in (cookie session)',
        body: LoginBody,
        response: { 200: Me },
      },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const user = await ctx.c.users.findOne({ email: req.body.email })
      dummyHash ??= hashPassword('not-a-real-password')
      const ok = await verifyPassword(
        user?.passwordHash ?? (await dummyHash),
        req.body.password,
      )
      if (!user || !ok || user.disabledAt)
        throw unauthorized('Email or password is incorrect')
      const session = await createSession(ctx, reply, user, isSecure(req))
      return { user: map.user(user), csrfToken: session.csrfToken }
    },
  )

  app.post(
    '/auth/logout',
    { schema: { tags: ['auth'], summary: 'Sign out', response: { 200: Ok } } },
    async (req, reply) => {
      const auth = await readSession(ctx, req)
      if (auth) await ctx.c.sessions.deleteOne({ _id: auth.session._id })
      reply.clearCookie(SESSION_COOKIE, { path: '/' })
      return { ok: true as const }
    },
  )

  app.get(
    '/me',
    {
      schema: {
        tags: ['auth'],
        summary: 'Current admin and CSRF token',
        response: { 200: Me },
      },
      preHandler: requireAdmin(ctx, { allowMustChange: true }),
    },
    async (req) => ({
      user: map.user(req.admin!.user),
      csrfToken: req.admin!.session.csrfToken,
    }),
  )

  app.post(
    '/me/password',
    {
      schema: {
        tags: ['auth'],
        summary: 'Change own password (required after a temporary password)',
        body: ChangePasswordBody,
        response: { 200: Me },
      },
      preHandler: requireAdmin(ctx, { allowMustChange: true }),
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req) => {
      const { user, session } = req.admin!
      if (!(await verifyPassword(user.passwordHash, req.body.currentPassword)))
        throw badRequest('Current password is incorrect')
      if (req.body.currentPassword === req.body.newPassword)
        throw badRequest('Choose a different password')
      const passwordHash = await hashPassword(req.body.newPassword)
      const now = ctx.now()
      await ctx.c.users.updateOne(
        { _id: user._id },
        { $set: { passwordHash, mustChangePassword: false, updatedAt: now } },
      )
      // Sign out every other session of this user.
      await ctx.c.sessions.deleteMany({
        userId: user._id,
        _id: { $ne: session._id },
      })
      await ctx.audit(
        { kind: 'user', id: user._id, label: user.email },
        'user.password_change',
        { kind: 'user', id: user._id },
      )
      const updated = (await ctx.c.users.findOne({ _id: user._id }))!
      return { user: map.user(updated), csrfToken: session.csrfToken }
    },
  )
}
