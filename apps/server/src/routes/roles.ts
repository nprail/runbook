import { z } from 'zod'
import {
  CreateRoleBody,
  IdParams,
  Ok,
  PutTemplateBody,
  Role,
  RoleTemplates,
  Template,
  UpdateRoleBody,
  PHASES,
} from '@runbook/contract'
import type { ObjectId } from 'mongodb'
import type { Api } from '../app.ts'
import type { RoleDoc, TemplateItemDoc } from '../db.ts'
import { adminActor, requireAdmin } from '../lib/auth.ts'
import { oid, type AppContext } from '../lib/context.ts'
import { newItemId } from '../lib/crypto.ts'
import { badRequest, conflict, notFound } from '../lib/errors.ts'
import * as map from '../lib/map.ts'

const PALETTE = [
  '#7AA2FF',
  '#6EE7A8',
  '#F6C066',
  '#C4A5FF',
  '#FF9A9A',
  '#5FD3D8',
  '#F0A6CA',
  '#B8E986',
]

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'role'
  )
}

export function roleRoutes(app: Api, ctx: AppContext) {
  const admin = requireAdmin(ctx)
  const tags = ['roles']

  async function roleOut(r: RoleDoc) {
    const live =
      r.activeTemplateVersion !== null
        ? await ctx.c.checklistTemplates.findOne({
            roleId: r._id,
            version: r.activeTemplateVersion,
          })
        : null
    const draft = await ctx.c.checklistTemplates.findOne({
      roleId: r._id,
      publishedAt: null,
    })
    return map.role(r, {
      itemCount: live?.items.length ?? 0,
      hasDraft: !!draft,
    })
  }

  async function getRole(id: string) {
    const r = await ctx.c.roles.findOne({
      _id: oid(id),
      campusId: ctx.campusId,
    })
    if (!r) throw notFound('Role not found')
    return r
  }

  app.get(
    '/roles',
    {
      schema: {
        tags,
        summary: 'List roles',
        querystring: z.object({
          includeArchived: z.coerce.boolean().optional(),
        }),
        response: { 200: z.array(Role) },
      },
      preHandler: admin,
    },
    async (req) => {
      const filter = req.query.includeArchived
        ? { campusId: ctx.campusId }
        : { campusId: ctx.campusId, archived: false }
      const roles = await ctx.c.roles
        .find(filter)
        .sort({ order: 1, name: 1 })
        .toArray()
      return Promise.all(roles.map(roleOut))
    },
  )

  app.post(
    '/roles',
    {
      schema: {
        tags,
        summary: 'Create a role',
        body: CreateRoleBody,
        response: { 200: Role },
      },
      preHandler: admin,
    },
    async (req) => {
      const count = await ctx.c.roles.countDocuments({ campusId: ctx.campusId })
      let slug = slugify(req.body.name)
      if (await ctx.c.roles.findOne({ campusId: ctx.campusId, slug }))
        slug = `${slug}-${count + 1}`
      const doc: RoleDoc = ctx.base({
        name: req.body.name,
        slug,
        color: req.body.color ?? PALETTE[count % PALETTE.length]!,
        icon: req.body.icon ?? 'checklist',
        order: count,
        archived: false,
        activeTemplateVersion: null,
      })
      await ctx.c.roles.insertOne(doc)
      await ctx.audit(
        adminActor(req),
        'role.create',
        { kind: 'role', id: doc._id },
        { name: doc.name },
      )
      ctx.bus.publish({ type: 'roles.changed' })
      return roleOut(doc)
    },
  )

  app.put(
    '/roles/order',
    {
      schema: {
        tags,
        summary: 'Reorder roles',
        body: z.object({ ids: z.array(z.string().regex(/^[a-f0-9]{24}$/)) }),
        response: { 200: Ok },
      },
      preHandler: admin,
    },
    async (req) => {
      await Promise.all(
        req.body.ids.map((id, order) =>
          ctx.c.roles.updateOne(
            { _id: oid(id), campusId: ctx.campusId },
            { $set: { order } },
          ),
        ),
      )
      ctx.bus.publish({ type: 'roles.changed' })
      return { ok: true as const }
    },
  )

  app.patch(
    '/roles/:id',
    {
      schema: {
        tags,
        summary: 'Update a role',
        params: IdParams,
        body: UpdateRoleBody,
        response: { 200: Role },
      },
      preHandler: admin,
    },
    async (req) => {
      const role = await getRole(req.params.id)
      await ctx.c.roles.updateOne(
        { _id: role._id },
        { $set: { ...req.body, updatedAt: ctx.now() } },
      )
      await ctx.audit(
        adminActor(req),
        'role.update',
        { kind: 'role', id: role._id },
        req.body,
      )
      ctx.bus.publish({ type: 'roles.changed' })
      return roleOut((await ctx.c.roles.findOne({ _id: role._id }))!)
    },
  )

  app.delete(
    '/roles/:id',
    {
      schema: {
        tags,
        summary: 'Delete a role with no history (archive it otherwise)',
        params: IdParams,
        response: { 200: Ok },
      },
      preHandler: admin,
    },
    async (req) => {
      const role = await getRole(req.params.id)
      if (
        await ctx.c.runs.findOne({
          roleId: role._id,
          firstActivityAt: { $ne: null },
        })
      ) {
        throw conflict('This role has checklist history. Archive it instead.')
      }
      await Promise.all([
        ctx.c.roles.deleteOne({ _id: role._id }),
        ctx.c.checklistTemplates.deleteMany({ roleId: role._id }),
        ctx.c.runs.deleteMany({ roleId: role._id }),
        ctx.c.tips.deleteMany({ roleId: role._id }),
        ctx.c.roleLinks.updateMany(
          { roleId: role._id, revokedAt: null },
          { $set: { revokedAt: ctx.now() } },
        ),
        ctx.c.devices.updateMany(
          { roleIds: role._id },
          { $pull: { roleIds: role._id } },
        ),
        ctx.c.training.updateMany(
          { 'attachments.roleId': role._id },
          { $pull: { attachments: { roleId: role._id } } },
        ),
      ])
      await ctx.audit(
        adminActor(req),
        'role.delete',
        { kind: 'role', id: role._id },
        { name: role.name },
      )
      ctx.bus.publish({ type: 'roles.changed' })
      return { ok: true as const }
    },
  )

  // ---------------- Templates ----------------

  app.get(
    '/roles/:id/template',
    {
      schema: {
        tags,
        summary: 'Live and draft checklist template',
        params: IdParams,
        response: { 200: RoleTemplates },
      },
      preHandler: admin,
    },
    async (req) => {
      const role = await getRole(req.params.id)
      const live =
        role.activeTemplateVersion !== null
          ? await ctx.c.checklistTemplates.findOne({
              roleId: role._id,
              version: role.activeTemplateVersion,
            })
          : null
      const draft = await ctx.c.checklistTemplates.findOne({
        roleId: role._id,
        publishedAt: null,
      })
      return {
        roleId: role._id.toHexString(),
        live: live ? map.template(live) : null,
        draft: draft ? map.template(draft) : null,
      }
    },
  )

  app.put(
    '/roles/:id/template',
    {
      schema: {
        tags,
        summary: 'Save the draft template (creates one if needed)',
        params: IdParams,
        body: PutTemplateBody,
        response: { 200: Template },
      },
      preHandler: admin,
    },
    async (req) => {
      const role = await getRole(req.params.id)
      const seen = new Set<string>()
      const counters: Record<string, number> = {
        setup: 0,
        service: 0,
        shutdown: 0,
      }
      const ordered = [...req.body.items].sort(
        (a, b) => PHASES.indexOf(a.phase) - PHASES.indexOf(b.phase),
      )
      const items: TemplateItemDoc[] = ordered.map((i) => {
        let itemId = i.itemId ?? newItemId()
        if (seen.has(itemId)) itemId = newItemId()
        seen.add(itemId)
        return {
          itemId,
          phase: i.phase,
          order: counters[i.phase]!++,
          title: i.title.trim(),
          details: i.details?.trim() || null,
          required: i.required,
          dueOffsetMin: i.dueOffsetMin ?? null,
        }
      })
      const now = ctx.now()
      const draft = await ctx.c.checklistTemplates.findOne({
        roleId: role._id,
        publishedAt: null,
      })
      if (draft) {
        await ctx.c.checklistTemplates.updateOne(
          { _id: draft._id },
          { $set: { items, updatedAt: now } },
        )
        return map.template({ ...draft, items })
      }
      const latest = await ctx.c.checklistTemplates
        .find({ roleId: role._id })
        .sort({ version: -1 })
        .limit(1)
        .next()
      const doc = ctx.base({
        roleId: role._id,
        version: (latest?.version ?? 0) + 1,
        publishedAt: null as Date | null,
        items,
      })
      await ctx.c.checklistTemplates.insertOne(doc)
      return map.template(doc)
    },
  )

  app.delete(
    '/roles/:id/template/draft',
    {
      schema: {
        tags,
        summary: 'Discard the draft template',
        params: IdParams,
        response: { 200: Ok },
      },
      preHandler: admin,
    },
    async (req) => {
      const role = await getRole(req.params.id)
      await ctx.c.checklistTemplates.deleteOne({
        roleId: role._id,
        publishedAt: null,
      })
      return { ok: true as const }
    },
  )

  app.post(
    '/roles/:id/template/publish',
    {
      schema: {
        tags,
        summary: 'Publish the draft as the new live version',
        params: IdParams,
        response: { 200: Template },
      },
      preHandler: admin,
    },
    async (req) => {
      const role = await getRole(req.params.id)
      const draft = await ctx.c.checklistTemplates.findOne({
        roleId: role._id,
        publishedAt: null,
      })
      if (!draft) throw badRequest('There is no draft to publish')
      if (!draft.items.length)
        throw badRequest('Add at least one item before publishing')
      const now = ctx.now()
      await ctx.c.checklistTemplates.updateOne(
        { _id: draft._id },
        { $set: { publishedAt: now, updatedAt: now } },
      )
      await ctx.c.roles.updateOne(
        { _id: role._id },
        { $set: { activeTemplateVersion: draft.version, updatedAt: now } },
      )
      // Runs that have not started yet move to the new version; started or closed runs keep theirs (spec 8.7).
      await ctx.c.runs.updateMany(
        { roleId: role._id, firstActivityAt: null, closedAt: null },
        { $set: { templateVersion: draft.version, updatedAt: now } },
      )
      await ctx.audit(
        adminActor(req),
        'template.publish',
        { kind: 'role', id: role._id },
        { version: draft.version, items: draft.items.length },
      )
      ctx.bus.publish({
        type: 'template.published',
        roleId: role._id.toHexString(),
      })
      return map.template({ ...draft, publishedAt: now })
    },
  )
}

export type { ObjectId }
