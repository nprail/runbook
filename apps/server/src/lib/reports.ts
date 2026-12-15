import { ObjectId } from 'mongodb'
import type { ReportDoc, TemplateDoc } from '../db.ts'
import type { AppContext } from './context.ts'
import * as map from './map.ts'

/** Hydrate report docs with the names an inbox needs. */
export async function reportsOut(ctx: AppContext, docs: ReportDoc[]) {
  const serviceIds = [...new Set(docs.map((d) => d.serviceId.toHexString()))]
  const roleIds = [...new Set(docs.map((d) => d.roleId.toHexString()))]
  const runIds = [...new Set(docs.map((d) => d.runId.toHexString()))]
  const [services, roles, runs] = await Promise.all([
    ctx.c.services
      .find({ _id: { $in: serviceIds.map((i) => new ObjectId(i)) } })
      .toArray(),
    ctx.c.roles
      .find({ _id: { $in: roleIds.map((i) => new ObjectId(i)) } })
      .toArray(),
    ctx.c.runs
      .find({ _id: { $in: runIds.map((i) => new ObjectId(i)) } })
      .toArray(),
  ])
  const templateCache = new Map<string, TemplateDoc | null>()
  const out = []
  for (const r of docs) {
    const service = services.find((s) => s._id.equals(r.serviceId))
    const role = roles.find((x) => x._id.equals(r.roleId))
    const run = runs.find((x) => x._id.equals(r.runId))
    const key = `${r.roleId.toHexString()}:${run?.templateVersion}`
    if (!templateCache.has(key)) {
      templateCache.set(
        key,
        run
          ? await ctx.c.checklistTemplates.findOne({
              roleId: r.roleId,
              version: run.templateVersion,
            })
          : null,
      )
    }
    const item =
      templateCache.get(key)?.items.find((i) => i.itemId === r.itemId) ??
      service?.extraSteps?.find((x) => x.itemId === r.itemId)
    out.push(
      map.report(r, {
        serviceName: service?.name ?? 'Service',
        serviceStartLocal: service?.startLocal ?? '1970-01-01T00:00',
        roleName: role?.name ?? 'Role',
        itemTitle: item?.title ?? 'Checklist item',
        itemDetails: item?.details ?? null,
      }),
    )
  }
  return out
}
