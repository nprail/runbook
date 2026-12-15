import type { FastifyReply, FastifyRequest } from 'fastify'
import { ObjectId } from 'mongodb'
import type { DeviceDoc, RoleLinkDoc, SessionDoc, UserDoc } from '../db.ts'
import type { Actor, AppContext } from './context.ts'
import { newCsrfToken, newSessionToken, safeEqual, sha256 } from './crypto.ts'
import { forbidden, unauthorized } from './errors.ts'

export const SESSION_COOKIE = 'rb_session'
export const LINK_HEADER = 'x-role-link'

export interface AdminAuth {
  user: UserDoc
  session: SessionDoc
}

export interface RunnerAuth {
  kind: 'device' | 'link' | 'admin'
  roleIds: ObjectId[] | 'all'
  device?: DeviceDoc
  link?: RoleLinkDoc
  user?: UserDoc
  name: string
}

declare module 'fastify' {
  interface FastifyRequest {
    admin?: AdminAuth
    runner?: RunnerAuth
  }
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

export async function createSession(
  ctx: AppContext,
  reply: FastifyReply,
  user: UserDoc,
  secure: boolean,
) {
  const settings = await ctx.settings()
  const token = newSessionToken()
  const now = ctx.now()
  const expiresAt = new Date(
    now.getTime() + settings.sessionLengthDays * 86_400_000,
  )
  const session: SessionDoc = {
    _id: new ObjectId(),
    tokenHash: sha256(token),
    userId: user._id,
    csrfToken: newCsrfToken(),
    createdAt: now,
    expiresAt,
  }
  await ctx.c.sessions.insertOne(session)
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure,
    signed: true,
    expires: expiresAt,
  })
  return session
}

export async function readSession(
  ctx: AppContext,
  req: FastifyRequest,
): Promise<AdminAuth | null> {
  const raw = req.cookies[SESSION_COOKIE]
  if (!raw) return null
  const unsigned = req.unsignCookie(raw)
  if (!unsigned.valid || !unsigned.value) return null
  const session = await ctx.c.sessions.findOne({
    tokenHash: sha256(unsigned.value),
  })
  if (!session || session.expiresAt <= ctx.now()) return null
  const user = await ctx.c.users.findOne({ _id: session.userId })
  if (!user || user.disabledAt) return null
  return { user, session }
}

function checkCsrf(req: FastifyRequest, session: SessionDoc) {
  if (!MUTATING.has(req.method)) return
  const header = req.headers['x-csrf-token']
  if (typeof header !== 'string' || !safeEqual(header, session.csrfToken)) {
    throw forbidden('Missing or invalid CSRF token')
  }
}

/** preHandler: signed-in admin, CSRF-checked for mutations. */
export function requireAdmin(
  ctx: AppContext,
  opts: { allowMustChange?: boolean } = {},
) {
  return async (req: FastifyRequest) => {
    const auth = await readSession(ctx, req)
    if (!auth) throw unauthorized()
    checkCsrf(req, auth.session)
    if (auth.user.mustChangePassword && !opts.allowMustChange) {
      throw forbidden('You must change your temporary password first')
    }
    req.admin = auth
  }
}

/**
 * preHandler for runner routes. Accepts, in order: a device token (Bearer), a role
 * link slug (x-role-link header), or an admin session (preview, every role).
 */
export function requireRunner(ctx: AppContext) {
  return async (req: FastifyRequest) => {
    const authz = req.headers.authorization
    if (authz?.startsWith('Bearer ')) {
      const token = authz.slice(7).trim()
      const device = await ctx.c.devices.findOne({ tokenHash: sha256(token) })
      if (!device || device.revokedAt)
        throw unauthorized('This station is not paired')
      const now = ctx.now()
      if (
        !device.lastSeenAt ||
        now.getTime() - device.lastSeenAt.getTime() > 30_000
      ) {
        await ctx.c.devices.updateOne(
          { _id: device._id },
          { $set: { lastSeenAt: now } },
        )
      }
      req.runner = {
        kind: 'device',
        roleIds: device.roleIds,
        device,
        name: device.name,
      }
      return
    }
    const slug = req.headers[LINK_HEADER]
    if (typeof slug === 'string' && slug) {
      const link = await ctx.c.roleLinks.findOne({ slug })
      if (!link || link.revokedAt)
        throw unauthorized('This link is no longer active')
      req.runner = {
        kind: 'link',
        roleIds: [link.roleId],
        link,
        name: 'Role link',
      }
      return
    }
    const admin = await readSession(ctx, req)
    if (admin && !admin.user.mustChangePassword) {
      checkCsrf(req, admin.session)
      req.admin = admin
      req.runner = {
        kind: 'admin',
        roleIds: 'all',
        user: admin.user,
        name: `Preview (${admin.user.name})`,
      }
      return
    }
    throw unauthorized(
      'A paired station, role link or admin session is required',
    )
  }
}

export function runnerAllows(auth: RunnerAuth, roleId: ObjectId): boolean {
  return auth.roleIds === 'all' || auth.roleIds.some((r) => r.equals(roleId))
}

export function assertRunnerRole(
  auth: RunnerAuth | undefined,
  roleId: ObjectId,
) {
  if (!auth || !runnerAllows(auth, roleId))
    throw forbidden('This role is not available here')
}

export function adminActor(req: FastifyRequest): Actor {
  const u = req.admin?.user
  return { kind: 'user', id: u?._id ?? null, label: u?.email ?? 'unknown' }
}

export function runnerActor(req: FastifyRequest): Actor {
  const r = req.runner
  if (r?.kind === 'device')
    return { kind: 'device', id: r.device!._id, label: r.device!.name }
  if (r?.kind === 'link')
    return { kind: 'link', id: r.link!._id, label: 'role link' }
  return adminActor(req)
}

export function isSecure(req: FastifyRequest): boolean {
  return req.protocol === 'https'
}
