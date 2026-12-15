import { z } from 'zod'
import {
  CreatePairingCodeBody,
  CreateRoleLinkBody,
  Device,
  IdParams,
  Ok,
  PairBody,
  PairingCode,
  PairResult,
  RoleLink,
  UpdateDeviceBody,
} from '@runbook/contract'
import { ObjectId as ObjectIdCtor, type ObjectId } from 'mongodb'
import type { Api } from '../app.ts'
import type { DeviceDoc, RoleLinkDoc } from '../db.ts'
import { adminActor, requireAdmin } from '../lib/auth.ts'
import { oid, type AppContext } from '../lib/context.ts'
import {
  newDeviceToken,
  newPairingCode,
  newSlug,
  normalizePairingCode,
  sha256,
} from '../lib/crypto.ts'
import { badRequest, notFound } from '../lib/errors.ts'
import * as map from '../lib/map.ts'

export function deviceRoutes(app: Api, ctx: AppContext) {
  const admin = requireAdmin(ctx)
  const tags = ['devices']

  async function checkRoles(ids: string[]): Promise<ObjectId[]> {
    const oids = [...new Set(ids)].map(oid)
    const found = await ctx.c.roles.countDocuments({
      _id: { $in: oids },
      campusId: ctx.campusId,
    })
    if (found !== oids.length) throw badRequest('Unknown role')
    return oids
  }

  app.post(
    '/devices/pairing-codes',
    {
      schema: {
        tags,
        summary: 'Create a one-time pairing code for a station',
        body: CreatePairingCodeBody,
        response: { 200: PairingCode },
      },
      preHandler: admin,
    },
    async (req) => {
      const settings = await ctx.settings()
      const roleIds = await checkRoles(req.body.roleIds)
      const code = newPairingCode()
      const now = ctx.now()
      const expiresAt = new Date(
        now.getTime() + settings.pairingCodeExpiryMin * 60_000,
      )
      await ctx.c.pairingCodes.insertOne({
        _id: new ObjectIdCtor(),
        campusId: ctx.campusId,
        pairingCodeHash: sha256(code),
        roleIds,
        name: req.body.name ?? null,
        createdAt: now,
        expiresAt,
      })
      return {
        code,
        expiresAt: expiresAt.toISOString(),
        name: req.body.name ?? null,
        roleIds: roleIds.map((r) => r.toHexString()),
      }
    },
  )

  app.post(
    '/devices/pair',
    {
      schema: {
        tags,
        summary: 'Exchange a pairing code for a device token (public)',
        body: PairBody,
        response: { 200: PairResult },
      },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req) => {
      const code = normalizePairingCode(req.body.code)
      const now = ctx.now()
      const pc = await ctx.c.pairingCodes.findOneAndDelete({
        pairingCodeHash: sha256(code),
        expiresAt: { $gt: now },
      })
      if (!pc) throw badRequest('That code is wrong or has expired')
      const token = newDeviceToken()
      const count = await ctx.c.devices.countDocuments({
        campusId: ctx.campusId,
      })
      const doc: DeviceDoc = ctx.base({
        name: pc.name ?? `Station ${count + 1}`,
        roleIds: pc.roleIds,
        lastRoleId: pc.roleIds.length === 1 ? pc.roleIds[0]! : null,
        tokenHash: sha256(token),
        pairedAt: now,
        lastSeenAt: now,
        revokedAt: null,
      })
      await ctx.c.devices.insertOne(doc)
      await ctx.audit(
        { kind: 'device', id: doc._id, label: doc.name },
        'device.pair',
        { kind: 'device', id: doc._id },
      )
      ctx.bus.publish({
        type: 'station.changed',
        deviceId: doc._id.toHexString(),
      })
      return { token, device: map.device(doc, now) }
    },
  )

  app.get(
    '/devices',
    {
      schema: {
        tags,
        summary: 'Paired stations',
        response: { 200: z.array(Device) },
      },
      preHandler: admin,
    },
    async () => {
      const docs = await ctx.c.devices
        .find({ campusId: ctx.campusId })
        .sort({ revokedAt: 1, name: 1 })
        .toArray()
      return docs.map((d) => map.device(d, ctx.now()))
    },
  )

  async function getDevice(id: string) {
    const d = await ctx.c.devices.findOne({
      _id: oid(id),
      campusId: ctx.campusId,
    })
    if (!d) throw notFound('Station not found')
    return d
  }

  app.patch(
    '/devices/:id',
    {
      schema: {
        tags,
        summary: 'Rename a station or change its roles',
        params: IdParams,
        body: UpdateDeviceBody,
        response: { 200: Device },
      },
      preHandler: admin,
    },
    async (req) => {
      const d = await getDevice(req.params.id)
      const set: Partial<DeviceDoc> = { updatedAt: ctx.now() }
      if (req.body.name) set.name = req.body.name
      if (req.body.roleIds) {
        set.roleIds = await checkRoles(req.body.roleIds)
        if (d.lastRoleId && !set.roleIds.some((r) => r.equals(d.lastRoleId!)))
          set.lastRoleId = null
      }
      await ctx.c.devices.updateOne({ _id: d._id }, { $set: set })
      ctx.bus.publish({
        type: 'station.changed',
        deviceId: d._id.toHexString(),
      })
      return map.device(
        (await ctx.c.devices.findOne({ _id: d._id }))!,
        ctx.now(),
      )
    },
  )

  app.post(
    '/devices/:id/revoke',
    {
      schema: {
        tags,
        summary: 'Revoke a station',
        params: IdParams,
        response: { 200: Device },
      },
      preHandler: admin,
    },
    async (req) => {
      const d = await getDevice(req.params.id)
      await ctx.c.devices.updateOne(
        { _id: d._id },
        { $set: { revokedAt: ctx.now(), updatedAt: ctx.now() } },
      )
      await ctx.audit(
        adminActor(req),
        'device.revoke',
        { kind: 'device', id: d._id },
        { name: d.name },
      )
      ctx.bus.publish({
        type: 'station.changed',
        deviceId: d._id.toHexString(),
      })
      return map.device(
        (await ctx.c.devices.findOne({ _id: d._id }))!,
        ctx.now(),
      )
    },
  )

  app.delete(
    '/devices/:id',
    {
      schema: {
        tags,
        summary: 'Delete a station record',
        params: IdParams,
        response: { 200: Ok },
      },
      preHandler: admin,
    },
    async (req) => {
      const d = await getDevice(req.params.id)
      await ctx.c.devices.deleteOne({ _id: d._id })
      await ctx.audit(
        adminActor(req),
        'device.delete',
        { kind: 'device', id: d._id },
        { name: d.name },
      )
      ctx.bus.publish({
        type: 'station.changed',
        deviceId: d._id.toHexString(),
      })
      return { ok: true as const }
    },
  )

  // ---------------- Role links ----------------

  app.get(
    '/role-links',
    {
      schema: {
        tags,
        summary: 'Active role links',
        response: { 200: z.array(RoleLink) },
      },
      preHandler: admin,
    },
    async () => {
      const settings = await ctx.settings()
      const links = await ctx.c.roleLinks
        .find({ campusId: ctx.campusId, revokedAt: null })
        .sort({ createdAt: 1 })
        .toArray()
      return links.map((l) => map.roleLink(l, settings.publicUrl))
    },
  )

  app.post(
    '/role-links',
    {
      schema: {
        tags,
        summary:
          'Create (or rotate) the link for a role; any previous link stops working',
        body: CreateRoleLinkBody,
        response: { 200: RoleLink },
      },
      preHandler: admin,
    },
    async (req) => {
      const [roleId] = await checkRoles([req.body.roleId])
      const now = ctx.now()
      const revoked = await ctx.c.roleLinks.updateMany(
        { roleId: roleId!, revokedAt: null },
        { $set: { revokedAt: now, updatedAt: now } },
      )
      const doc: RoleLinkDoc = ctx.base({
        roleId: roleId!,
        slug: newSlug(),
        revokedAt: null,
        uploadBytesUsed: 0,
      })
      await ctx.c.roleLinks.insertOne(doc)
      await ctx.audit(
        adminActor(req),
        revoked.modifiedCount ? 'link.rotate' : 'link.create',
        { kind: 'roleLink', id: doc._id },
        { roleId: roleId!.toHexString() },
      )
      return map.roleLink(doc, (await ctx.settings()).publicUrl)
    },
  )

  app.delete(
    '/role-links/:id',
    {
      schema: {
        tags,
        summary: 'Revoke a role link',
        params: IdParams,
        response: { 200: Ok },
      },
      preHandler: admin,
    },
    async (req) => {
      const _id = oid(req.params.id)
      const res = await ctx.c.roleLinks.updateOne(
        { _id, campusId: ctx.campusId, revokedAt: null },
        { $set: { revokedAt: ctx.now() } },
      )
      if (!res.matchedCount) throw notFound('Link not found')
      await ctx.audit(adminActor(req), 'link.revoke', {
        kind: 'roleLink',
        id: _id,
      })
      return { ok: true as const }
    },
  )
}
