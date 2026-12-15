import { ObjectId } from 'mongodb'
import type { Settings } from '@runbook/contract'
import {
  addMinutes,
  combine,
  datePart,
  diffMinutes,
  weekdayOf,
} from '@runbook/contract/time'
import type {
  RoleDoc,
  RunDoc,
  ServiceDoc,
  ServiceStatus,
  TemplateDoc,
  TemplateItemDoc,
} from '../db.ts'
import type { Actor, AppContext } from './context.ts'
import { sortItems } from './map.ts'

// ---------------------------------------------------------------------------
// Pure time rules (spec 6.1 and 8). All on floating local strings.
// ---------------------------------------------------------------------------

export function effectiveEnd(
  s: Pick<ServiceDoc, 'startLocal' | 'endLocal'>,
  settings: Settings,
): string {
  return (
    s.endLocal ?? addMinutes(s.startLocal, settings.defaultServiceLengthMin)
  )
}

export function isReopened(
  s: Pick<ServiceDoc, 'reopenUntil'>,
  now: Date,
): boolean {
  return !!s.reopenUntil && s.reopenUntil > now
}

/** Should the scheduler close this service now? */
export function shouldAutoClose(
  s: ServiceDoc,
  nowLocal: string,
  now: Date,
  settings: Settings,
): boolean {
  if (s.closedAt && !isReopened(s, now)) return false // already closed
  if (s.reopenUntil) return s.reopenUntil <= now // reopened: closes when the window ends
  return (
    nowLocal >=
    addMinutes(effectiveEnd(s, settings), settings.autoCloseAfterMin)
  )
}

export function computeStatus(
  s: ServiceDoc,
  nowLocal: string,
  now: Date,
  settings: Settings,
): ServiceStatus {
  if (isReopened(s, now)) return 'live'
  if (s.closedAt) return 'closed'
  if (
    nowLocal >=
    addMinutes(effectiveEnd(s, settings), settings.autoCloseAfterMin)
  )
    return 'closed'
  const opens = addMinutes(s.startLocal, -settings.runnerWindowBeforeHours * 60)
  return nowLocal >= opens ? 'live' : 'upcoming'
}

/**
 * Pick the service a runner should show (spec 8.3): a reopened one first, then one in
 * progress, then the next within the window before start, then the most recent one
 * still inside the window after its end.
 */
export function pickCurrentService(
  services: ServiceDoc[],
  nowLocal: string,
  now: Date,
  settings: Settings,
): ServiceDoc | null {
  const open = services.filter(
    (s) => computeStatus(s, nowLocal, now, settings) !== 'closed',
  )
  const reopened = open
    .filter((s) => isReopened(s, now))
    .sort((a, b) => (a.reopenUntil! < b.reopenUntil! ? 1 : -1))
  if (reopened[0]) return reopened[0]
  const inProgress = open
    .filter(
      (s) => s.startLocal <= nowLocal && nowLocal < effectiveEnd(s, settings),
    )
    .sort((a, b) => a.startLocal.localeCompare(b.startLocal))
  if (inProgress[0]) return inProgress[0]
  const upcoming = open
    .filter(
      (s) =>
        s.startLocal > nowLocal &&
        nowLocal >=
          addMinutes(s.startLocal, -settings.runnerWindowBeforeHours * 60),
    )
    .sort((a, b) => a.startLocal.localeCompare(b.startLocal))
  if (upcoming[0]) return upcoming[0]
  const recent = open
    .filter((s) => {
      const end = effectiveEnd(s, settings)
      return (
        end <= nowLocal &&
        nowLocal < addMinutes(end, settings.runnerWindowAfterHours * 60)
      )
    })
    .sort((a, b) =>
      effectiveEnd(b, settings).localeCompare(effectiveEnd(a, settings)),
    )
  return recent[0] ?? null
}

/** Local start strings a weekly rule produces from `fromLocal` through `daysAhead` days. */
export function expandRule(
  rule: { weekday: number; startTime: string; daysAhead: number },
  fromLocal: string,
): string[] {
  const out: string[] = []
  const startDay = combine(datePart(fromLocal), '00:00')
  for (let d = 0; d <= rule.daysAhead; d++) {
    const day = addMinutes(startDay, d * 24 * 60)
    if (weekdayOf(day) !== rule.weekday) continue
    const start = combine(datePart(day), rule.startTime)
    if (start >= fromLocal) out.push(start)
  }
  return out
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

export async function publishedTemplate(
  ctx: AppContext,
  role: RoleDoc,
  version = role.activeTemplateVersion,
): Promise<TemplateDoc | null> {
  if (version === null) return null
  return ctx.c.checklistTemplates.findOne({
    roleId: role._id,
    version,
    publishedAt: { $ne: null },
  })
}

/** One-off steps sort after the template's steps in the same phase. */
export const EXTRA_ORDER_BASE = 100_000

export interface Checklist {
  template: TemplateDoc | null
  /** Template steps plus this service's one-off steps for the role, in display order. */
  items: TemplateItemDoc[]
  extraIds: Set<string>
}

/**
 * The checklist a run actually uses: the pinned template version plus any
 * one-off steps added to the service for this role.
 */
export async function runChecklist(
  ctx: AppContext,
  role: RoleDoc,
  run: Pick<RunDoc, 'templateVersion'> | null,
  service: Pick<ServiceDoc, 'extraSteps'> | null,
): Promise<Checklist> {
  const template = await publishedTemplate(
    ctx,
    role,
    run?.templateVersion ?? role.activeTemplateVersion,
  )
  const extras = (service?.extraSteps ?? [])
    .filter((x) => x.roleId.equals(role._id))
    .map(({ roleId: _r, ...x }) => ({
      ...x,
      order: EXTRA_ORDER_BASE + x.order,
    }))
  return {
    template,
    items: sortItems([...(template?.items ?? []), ...extras]),
    extraIds: new Set(extras.map((x) => x.itemId)),
  }
}

/** Get or lazily create the run for a role and service (spec 8.2). */
export async function ensureRun(
  ctx: AppContext,
  service: ServiceDoc,
  role: RoleDoc,
): Promise<RunDoc | null> {
  const existing = await ctx.c.runs.findOne({
    serviceId: service._id,
    roleId: role._id,
  })
  if (existing) return existing
  if (role.activeTemplateVersion === null || role.archived) return null
  const doc: RunDoc = {
    ...ctx.base({}),
    serviceId: service._id,
    roleId: role._id,
    templateVersion: role.activeTemplateVersion,
    items: {},
    firstActivityAt: null,
    lastActivityAt: null,
    completedAt: null,
    closedAt:
      service.closedAt && !isReopened(service, ctx.now())
        ? service.closedAt
        : null,
    reopenedAt: null,
    reopenedBy: null,
  }
  try {
    await ctx.c.runs.insertOne(doc)
    return doc
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      return ctx.c.runs.findOne({ serviceId: service._id, roleId: role._id })
    }
    throw err
  }
}

export async function activeRoles(ctx: AppContext): Promise<RoleDoc[]> {
  return ctx.c.roles
    .find({ campusId: ctx.campusId, archived: false })
    .sort({ order: 1, name: 1 })
    .toArray()
}

export async function ensureRunsForService(
  ctx: AppContext,
  service: ServiceDoc,
): Promise<void> {
  for (const role of await activeRoles(ctx)) await ensureRun(ctx, service, role)
}

export async function createService(
  ctx: AppContext,
  input: {
    name: string
    startLocal: string
    endLocal: string | null
    scheduleRuleId?: ObjectId | null
  },
): Promise<ServiceDoc> {
  const settings = await ctx.settings()
  const doc: ServiceDoc = {
    ...ctx.base({}),
    name: input.name,
    startLocal: input.startLocal,
    endLocal: input.endLocal,
    scheduleRuleId: input.scheduleRuleId ?? null,
    status: 'upcoming',
    closedAt: null,
    reopenUntil: null,
  }
  doc.status = computeStatus(doc, await ctx.nowLocal(), ctx.now(), settings)
  await ctx.c.services.insertOne(doc)
  await ensureRunsForService(ctx, doc)
  ctx.bus.publish({ type: 'service.changed', serviceId: doc._id.toHexString() })
  return doc
}

export async function closeService(
  ctx: AppContext,
  service: ServiceDoc,
  actor: Actor | null,
): Promise<void> {
  const now = ctx.now()
  await ctx.c.services.updateOne(
    { _id: service._id },
    {
      $set: {
        status: 'closed',
        closedAt: now,
        reopenUntil: null,
        updatedAt: now,
      },
    },
  )
  await ctx.c.runs.updateMany(
    { serviceId: service._id, closedAt: null },
    { $set: { closedAt: now, updatedAt: now } },
  )
  if (actor)
    await ctx.audit(actor, 'service.close', {
      kind: 'service',
      id: service._id,
    })
  ctx.bus.publish({
    type: 'service.changed',
    serviceId: service._id.toHexString(),
  })
}

/** Reopen a whole service, or one run in it (spec 8.6). */
export async function reopen(
  ctx: AppContext,
  service: ServiceDoc,
  actor: Actor,
  runId?: ObjectId,
): Promise<void> {
  const settings = await ctx.settings()
  const now = ctx.now()
  const reopenUntil = new Date(
    now.getTime() + settings.reopenWindowHours * 3_600_000,
  )
  await ctx.c.services.updateOne(
    { _id: service._id },
    {
      $set: {
        status: 'live',
        closedAt: service.closedAt ?? now,
        reopenUntil,
        updatedAt: now,
      },
    },
  )
  const filter = runId
    ? { _id: runId, serviceId: service._id }
    : { serviceId: service._id }
  await ctx.c.runs.updateMany(filter, {
    $set: {
      closedAt: null,
      reopenedAt: now,
      reopenedBy: actor.id,
      updatedAt: now,
    },
  })
  if (!runId) {
    // Roles that never opened this service still get a run.
    await ensureRunsForService(ctx, { ...service, closedAt: null, reopenUntil })
  } else {
    // Other runs of a partially reopened service stay read-only.
    await ctx.c.runs.updateMany(
      { serviceId: service._id, _id: { $ne: runId }, closedAt: null },
      { $set: { closedAt: now } },
    )
  }
  await ctx.audit(
    actor,
    runId ? 'run.reopen' : 'service.reopen',
    { kind: runId ? 'run' : 'service', id: runId ?? service._id },
    {
      reopenUntil: reopenUntil.toISOString(),
    },
  )
  ctx.bus.publish({
    type: 'service.changed',
    serviceId: service._id.toHexString(),
  })
}

// ---------------------------------------------------------------------------
// Scheduler (spec 5.1): rules → services, statuses, auto-close.
// ---------------------------------------------------------------------------

export async function generateFromRules(ctx: AppContext): Promise<number> {
  const nowLocal = await ctx.nowLocal()
  const settings = await ctx.settings()
  let created = 0
  const rules = await ctx.c.scheduleRules
    .find({ campusId: ctx.campusId, active: true })
    .toArray()
  for (const rule of rules) {
    for (const startLocal of expandRule(rule, nowLocal)) {
      const exists = await ctx.c.services.findOne({
        scheduleRuleId: rule._id,
        startLocal,
      })
      if (exists) continue
      const endLocal = rule.durationMin
        ? addMinutes(startLocal, rule.durationMin)
        : null
      await createService(ctx, {
        name: rule.name,
        startLocal,
        endLocal,
        scheduleRuleId: rule._id,
      })
      created++
    }
  }
  void settings
  return created
}

export async function updateStatuses(ctx: AppContext): Promise<void> {
  const settings = await ctx.settings()
  const nowLocal = await ctx.nowLocal()
  const now = ctx.now()
  const open = await ctx.c.services
    .find({
      campusId: ctx.campusId,
      $or: [{ status: { $ne: 'closed' } }, { reopenUntil: { $ne: null } }],
    })
    .toArray()
  for (const s of open) {
    if (shouldAutoClose(s, nowLocal, now, settings)) {
      await closeService(ctx, s, null)
      await ctx.audit(
        { kind: 'system', id: null, label: 'scheduler' },
        'service.autoclose',
        { kind: 'service', id: s._id },
      )
      continue
    }
    const status = computeStatus(s, nowLocal, now, settings)
    if (status !== s.status) {
      await ctx.c.services.updateOne(
        { _id: s._id },
        { $set: { status, updatedAt: now } },
      )
      ctx.bus.publish({
        type: 'service.changed',
        serviceId: s._id.toHexString(),
      })
    }
  }
}

export async function tick(ctx: AppContext): Promise<void> {
  if (!(await ctx.c.settings.findOne({ campusId: ctx.campusId }))) return // not set up yet
  await generateFromRules(ctx)
  await updateStatuses(ctx)
}

export function startScheduler(
  ctx: AppContext,
  log: { error: (o: unknown, m: string) => void },
  intervalMs = 60_000,
): () => void {
  let running = false
  const run = async () => {
    if (running) return
    running = true
    try {
      await tick(ctx)
    } catch (err) {
      log.error({ err }, 'scheduler tick failed')
    } finally {
      running = false
    }
  }
  void run()
  const t = setInterval(run, intervalMs)
  t.unref()
  return () => clearInterval(t)
}

export function minutesBetween(a: string, b: string): number {
  return diffMinutes(a, b)
}
