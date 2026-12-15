import { ObjectId } from 'mongodb'
import type { z } from 'zod'
import type * as C from '@runbook/contract'
import type { HelpRequestDoc } from '../db.ts'
import type { AppContext } from './context.ts'
import { runChecklist } from './lifecycle.ts'

type Out<T extends z.ZodType> = z.infer<T>

export const ACTIVE_HELP = ['open', 'acknowledged'] as const

/** Hydrate help requests with role names and step titles. */
export async function helpOut(
  ctx: AppContext,
  docs: HelpRequestDoc[],
): Promise<Out<typeof C.HelpRequest>[]> {
  if (!docs.length) return []
  const ids = (k: 'roleId' | 'runId' | 'serviceId') => [
    ...new Map(docs.map((d) => [d[k].toHexString(), d[k]])).values(),
  ]
  const [roles, runs, services] = await Promise.all([
    ctx.c.roles.find({ _id: { $in: ids('roleId') } }).toArray(),
    ctx.c.runs.find({ _id: { $in: ids('runId') } }).toArray(),
    ctx.c.services.find({ _id: { $in: ids('serviceId') } }).toArray(),
  ])
  const out: Out<typeof C.HelpRequest>[] = []
  for (const d of docs) {
    const role = roles.find((r) => r._id.equals(d.roleId))
    let itemTitle: string | null = null
    if (d.itemId && role) {
      const run = runs.find((r) => r._id.equals(d.runId)) ?? null
      const service = services.find((s) => s._id.equals(d.serviceId)) ?? null
      const { items } = await runChecklist(ctx, role, run, service)
      itemTitle = items.find((i) => i.itemId === d.itemId)?.title ?? null
    }
    out.push({
      id: d._id.toHexString(),
      serviceId: d.serviceId.toHexString(),
      runId: d.runId.toHexString(),
      roleId: d.roleId.toHexString(),
      roleName: role?.name ?? 'A role',
      itemId: d.itemId,
      itemTitle,
      message: d.message,
      status: d.status,
      createdAt: d.createdAt.toISOString(),
      acknowledgedAt: d.acknowledgedAt?.toISOString() ?? null,
      acknowledgedBy: d.acknowledgedBy?.name ?? null,
      resolvedAt: d.resolvedAt?.toISOString() ?? null,
    })
  }
  return out
}

export async function activeHelpForRun(
  ctx: AppContext,
  runId: ObjectId,
): Promise<HelpRequestDoc | null> {
  return ctx.c.helpRequests.findOne(
    { runId, status: { $in: [...ACTIVE_HELP] } },
    { sort: { createdAt: -1 } },
  )
}

/** "Sound needs help: Check wireless mic batteries · Mic 3 is dead" */
export function helpSummary(h: Out<typeof C.HelpRequest>): string {
  return [h.itemTitle ? `With “${h.itemTitle}”` : null, h.message]
    .filter(Boolean)
    .join(' · ')
}
