import { ExportQuery } from '@runbook/contract'
import type { Api } from '../app.ts'
import { adminActor, requireAdmin } from '../lib/auth.ts'
import type { AppContext } from '../lib/context.ts'

type Row = Record<string, string | number | boolean | null>

export function toCsv(rows: Row[]): string {
  if (!rows.length) return ''
  const cols = Object.keys(rows[0]!)
  const esc = (v: Row[string]) => {
    if (v === null || v === undefined) return ''
    const s = String(v)
    // Neutralize spreadsheet formula injection.
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  return (
    [
      cols.join(','),
      ...rows.map((r) => cols.map((c) => esc(r[c] ?? null)).join(',')),
    ].join('\n') + '\n'
  )
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

/**
 * Data export (spec 4.5). Service times stay floating local strings; event
 * timestamps are UTC instants. Secrets (password hashes, token hashes) are never exported.
 */
export async function collectExport(ctx: AppContext) {
  const [roles, templates, services, runs, reports, tips, training, rules] =
    await Promise.all([
      ctx.c.roles.find({ campusId: ctx.campusId }).toArray(),
      ctx.c.checklistTemplates.find({ campusId: ctx.campusId }).toArray(),
      ctx.c.services
        .find({ campusId: ctx.campusId })
        .sort({ startLocal: 1 })
        .toArray(),
      ctx.c.runs.find({ campusId: ctx.campusId }).toArray(),
      ctx.c.reports.find({ campusId: ctx.campusId }).toArray(),
      ctx.c.tips.find({ campusId: ctx.campusId }).toArray(),
      ctx.c.training.find({ campusId: ctx.campusId }).toArray(),
      ctx.c.scheduleRules.find({ campusId: ctx.campusId }).toArray(),
    ])
  const roleName = new Map(roles.map((r) => [r._id.toHexString(), r.name]))
  const serviceById = new Map(services.map((s) => [s._id.toHexString(), s]))
  const itemTitle = (roleId: string, version: number, itemId: string) =>
    templates
      .find((t) => t.roleId.toHexString() === roleId && t.version === version)
      ?.items.find((i) => i.itemId === itemId)?.title ??
    services.flatMap((s) => s.extraSteps ?? []).find((x) => x.itemId === itemId)
      ?.title ??
    itemId

  const datasets = {
    roles: roles.map((r) => ({
      id: r._id.toHexString(),
      name: r.name,
      color: r.color,
      order: r.order,
      archived: r.archived,
      activeTemplateVersion: r.activeTemplateVersion,
    })),
    templates: templates.map((t) => ({
      roleId: t.roleId.toHexString(),
      version: t.version,
      publishedAt: iso(t.publishedAt),
      items: t.items,
    })),
    scheduleRules: rules.map((r) => ({
      id: r._id.toHexString(),
      name: r.name,
      weekday: r.weekday,
      startTime: r.startTime,
      durationMin: r.durationMin,
      daysAhead: r.daysAhead,
      active: r.active,
    })),
    services: services.map((s) => ({
      id: s._id.toHexString(),
      name: s.name,
      startLocal: s.startLocal,
      endLocal: s.endLocal,
      status: s.status,
      closedAt: iso(s.closedAt),
    })),
    runs: runs.map((r) => ({
      id: r._id.toHexString(),
      serviceId: r.serviceId.toHexString(),
      roleId: r.roleId.toHexString(),
      templateVersion: r.templateVersion,
      items: Object.fromEntries(
        Object.entries(r.items).map(([k, v]) => [
          k,
          {
            done: v.done,
            doneAt: iso(v.doneAt),
            note: v.note,
            updatedAt: iso(v.updatedAt),
          },
        ]),
      ),
      firstActivityAt: iso(r.firstActivityAt),
      lastActivityAt: iso(r.lastActivityAt),
      completedAt: iso(r.completedAt),
      closedAt: iso(r.closedAt),
    })),
    reports: reports.map((r) => ({
      id: r._id.toHexString(),
      serviceId: r.serviceId.toHexString(),
      roleId: r.roleId.toHexString(),
      itemId: r.itemId,
      text: r.text,
      status: r.status,
      createdAt: iso(r.createdAt),
      resolvedAt: iso(r.resolvedAt),
      resolution: r.resolution,
      photos: r.photoFileIds.length,
    })),
    tips: tips.map((t) => ({
      id: t._id.toHexString(),
      roleId: t.roleId.toHexString(),
      itemId: t.itemId,
      text: t.text,
      archived: t.archived,
      createdAt: iso(t.createdAt),
    })),
    training: training.map((t) => ({
      id: t._id.toHexString(),
      type: t.type,
      title: t.title,
      url: t.url,
      body: t.body,
      attachments: t.attachments.map((a) => ({
        roleId: a.roleId.toHexString(),
        itemId: a.itemId,
      })),
    })),
  }

  const csv = {
    roles: datasets.roles.map(
      ({ id, name, color, order, archived, activeTemplateVersion }) => ({
        id,
        name,
        color,
        order,
        archived,
        activeTemplateVersion,
      }),
    ),
    services: datasets.services,
    runs: runs.flatMap((r) => {
      const s = serviceById.get(r.serviceId.toHexString())
      const rid = r.roleId.toHexString()
      const tpl = templates.find(
        (t) => t.roleId.equals(r.roleId) && t.version === r.templateVersion,
      )
      const extras = (s?.extraSteps ?? []).filter((x) =>
        x.roleId.equals(r.roleId),
      )
      return [...(tpl?.items ?? []), ...extras].map((i) => {
        const st = r.items[i.itemId]
        return {
          oneOff: extras.includes(i as (typeof extras)[number]),
          service: s?.name ?? '',
          serviceStartLocal: s?.startLocal ?? '',
          role: roleName.get(rid) ?? rid,
          phase: i.phase,
          item: i.title,
          required: i.required,
          done: !!st?.done,
          doneAt: iso(st?.doneAt),
          note: st?.note ?? null,
        }
      })
    }),
    reports: reports.map((r) => {
      const s = serviceById.get(r.serviceId.toHexString())
      const run = runs.find((x) => x._id.equals(r.runId))
      return {
        service: s?.name ?? '',
        serviceStartLocal: s?.startLocal ?? '',
        role: roleName.get(r.roleId.toHexString()) ?? '',
        item: itemTitle(
          r.roleId.toHexString(),
          run?.templateVersion ?? 0,
          r.itemId,
        ),
        text: r.text,
        status: r.status,
        createdAt: iso(r.createdAt),
        resolvedAt: iso(r.resolvedAt),
        resolution: r.resolution,
      }
    }),
    tips: datasets.tips.map((t) => ({
      ...t,
      role: roleName.get(t.roleId) ?? '',
    })),
    training: datasets.training.map((t) => ({
      id: t.id,
      type: t.type,
      title: t.title,
      url: t.url,
      attachedTo: t.attachments
        .map((a) => roleName.get(a.roleId) ?? '')
        .join('; '),
    })),
  }
  return { datasets, csv }
}

export function exportRoutes(app: Api, ctx: AppContext) {
  app.get(
    '/export',
    {
      schema: {
        tags: ['export'],
        summary: 'Export data as JSON (everything) or CSV (one dataset)',
        querystring: ExportQuery,
      },
      preHandler: requireAdmin(ctx),
    },
    async (req, reply) => {
      const { format, dataset } = req.query
      const { datasets, csv } = await collectExport(ctx)
      const settings = await ctx.settings()
      await ctx.audit(
        adminActor(req),
        'export',
        { kind: 'export', id: null },
        { format, dataset },
      )
      const stamp = (await ctx.nowLocal()).slice(0, 10)
      if (format === 'json') {
        const body =
          dataset === 'all'
            ? {
                exportedAt: ctx.now().toISOString(),
                churchName: settings.churchName,
                timezone: settings.timezone,
                ...datasets,
              }
            : { [dataset]: datasets[dataset] }
        reply.header(
          'content-disposition',
          `attachment; filename="runbook-${dataset}-${stamp}.json"`,
        )
        return reply
          .type('application/json')
          .send(JSON.stringify(body, null, 2))
      }
      const key = dataset === 'all' ? 'runs' : dataset
      reply.header(
        'content-disposition',
        `attachment; filename="runbook-${key}-${stamp}.csv"`,
      )
      return reply
        .type('text/csv; charset=utf-8')
        .send(toCsv(csv[key] as Row[]))
    },
  )
}
