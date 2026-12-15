import type { ObjectId } from 'mongodb'
import type { z } from 'zod'
import type * as C from '@runbook/contract'
import { PHASES, type Phase, type Settings } from '@runbook/contract'
import {
  addMinutes,
  datePart,
  diffMinutes,
  formatClock,
  formatRelativeMinutes,
} from '@runbook/contract/time'
import type {
  ReportDoc,
  RoleDoc,
  RunDoc,
  ServiceDoc,
  TemplateItemDoc,
} from '../db.ts'
import type { AppContext } from './context.ts'
import {
  activeRoles,
  computeStatus,
  effectiveEnd,
  ensureRun,
  isReopened,
  pickCurrentService,
  runChecklist,
} from './lifecycle.ts'
import { ACTIVE_HELP, activeHelpForRun, helpOut, helpSummary } from './help.ts'
import * as map from './map.ts'

async function currentHelp(ctx: AppContext, runId: ObjectId) {
  const h = await activeHelpForRun(ctx, runId)
  return h ? (await helpOut(ctx, [h]))[0]! : null
}

type Out<T extends z.ZodType> = z.infer<T>

/** The deadline of an item on the wall clock, or null if it has none (spec 4.1). */
export function itemDueLocal(
  item: TemplateItemDoc,
  service: Pick<ServiceDoc, 'startLocal' | 'endLocal'>,
  settings: Settings,
): string | null {
  if (item.dueOffsetMin === null || item.dueOffsetMin === undefined) return null
  const anchor =
    item.phase === 'shutdown'
      ? effectiveEnd(service, settings)
      : service.startLocal
  return addMinutes(anchor, item.dueOffsetMin)
}

export function serviceInfo(
  s: ServiceDoc,
  nowLocal: string,
  now: Date,
  settings: Settings,
): Out<typeof C.RunnerServiceInfo> {
  const end = effectiveEnd(s, settings)
  return {
    ...map.service(s, computeStatus(s, nowLocal, now, settings)),
    effectiveEndLocal: end,
    minutesUntilStart: diffMinutes(nowLocal, s.startLocal),
    minutesUntilEnd: diffMinutes(nowLocal, end),
  }
}

export function isRunReadOnly(
  run: RunDoc | null,
  service: ServiceDoc | null,
  now: Date,
): boolean {
  if (!run || !service) return true
  if (run.closedAt) return true
  return !!service.closedAt && !isReopened(service, now)
}

async function candidateServices(
  ctx: AppContext,
  nowLocal: string,
  settings: Settings,
): Promise<ServiceDoc[]> {
  const span =
    Math.max(
      settings.runnerWindowBeforeHours,
      settings.runnerWindowAfterHours,
    ) *
      60 +
    24 * 60 +
    settings.autoCloseAfterMin
  return ctx.c.services
    .find({
      campusId: ctx.campusId,
      $or: [
        {
          startLocal: {
            $gte: addMinutes(nowLocal, -span),
            $lte: addMinutes(nowLocal, span),
          },
        },
        { reopenUntil: { $gt: ctx.now() } },
      ],
    })
    .toArray()
}

export async function currentService(
  ctx: AppContext,
): Promise<ServiceDoc | null> {
  const settings = await ctx.settings()
  const nowLocal = await ctx.nowLocal()
  return pickCurrentService(
    await candidateServices(ctx, nowLocal, settings),
    nowLocal,
    ctx.now(),
    settings,
  )
}

export async function buildRunnerCurrent(
  ctx: AppContext,
  role: RoleDoc,
): Promise<Out<typeof C.RunnerCurrent>> {
  const settings = await ctx.settings()
  const nowLocal = await ctx.nowLocal()
  const now = ctx.now()
  const service = await currentService(ctx)
  const run = service ? await ensureRun(ctx, service, role) : null
  const { items, extraIds } = await runChecklist(ctx, role, run, service)

  const [tips, trainingDocs] = await Promise.all([
    ctx.c.tips
      .find({ roleId: role._id, archived: false })
      .sort({ createdAt: -1 })
      .toArray(),
    ctx.c.training
      .find({ 'attachments.roleId': role._id })
      .sort({ title: 1 })
      .toArray(),
  ])
  const files = await ctx.c.files
    .find({
      _id: {
        $in: trainingDocs
          .map((t) => t.fileId)
          .filter((x): x is ObjectId => !!x),
      },
    })
    .toArray()
  const training = trainingDocs.map((t) =>
    map.training(
      t,
      files.find((f) => t.fileId && f._id.equals(t.fileId))?.name ?? null,
    ),
  )

  const outItems = items.map((item) => {
    const dueLocal = service ? itemDueLocal(item, service, settings) : null
    const minutesUntilDue = dueLocal ? diffMinutes(nowLocal, dueLocal) : null
    const done = !!run?.items[item.itemId]?.done
    const dueState: Out<typeof C.DueState> = done
      ? 'done'
      : minutesUntilDue === null
        ? 'none'
        : minutesUntilDue < 0
          ? 'overdue'
          : minutesUntilDue <= 10
            ? 'soon'
            : 'upcoming'
    const trainingIds = trainingDocs
      .filter((t) =>
        t.attachments.some(
          (a) => a.roleId.equals(role._id) && a.itemId === item.itemId,
        ),
      )
      .map((t) => t._id.toHexString())
    return {
      ...map.templateItem(item),
      dueLocal,
      minutesUntilDue,
      dueState,
      tips: tips.filter((t) => t.itemId === item.itemId).map(map.tip),
      trainingIds,
      oneOff: extraIds.has(item.itemId),
    }
  })

  return {
    nowLocal,
    role: map.runnerRole(role),
    service: service ? serviceInfo(service, nowLocal, now, settings) : null,
    run: run ? map.run(run, items) : null,
    items: outItems,
    training,
    readOnly: isRunReadOnly(run, service, now),
    help: run ? await currentHelp(ctx, run._id) : null,
  }
}

// ---------------------------------------------------------------------------
// Dashboard (spec 4.2)
// ---------------------------------------------------------------------------

const PHASE_LABEL: Record<Phase, string> = {
  setup: 'Setup',
  service: 'Service',
  shutdown: 'Shutdown',
}

interface RoleProgress {
  role: RoleDoc
  run: RunDoc | null
  items: TemplateItemDoc[]
  done: number
  overdue: TemplateItemDoc[]
  noActivityThreshold: string | null
}

async function roleProgress(
  ctx: AppContext,
  service: ServiceDoc,
  role: RoleDoc,
  settings: Settings,
  nowLocal: string,
): Promise<RoleProgress> {
  const run = await ensureRun(ctx, service, role)
  const { items } = await runChecklist(ctx, role, run, service)
  const done = items.filter((i) => run?.items[i.itemId]?.done).length
  const overdue = items.filter((i) => {
    if (!i.required || run?.items[i.itemId]?.done) return false
    const due = itemDueLocal(i, service, settings)
    return !!due && due < nowLocal
  })
  const setupDues = items
    .filter((i) => i.phase === 'setup')
    .map((i) => itemDueLocal(i, service, settings))
    .filter((d): d is string => !!d)
    .sort()
  const noActivityThreshold = items.length
    ? (setupDues[0] ??
      addMinutes(service.startLocal, -settings.noActivityWarningMin))
    : null
  return { role, run, items, done, overdue, noActivityThreshold }
}

function relativeInstant(nowMs: number, then: Date): string {
  const min = Math.round((then.getTime() - nowMs) / 60_000)
  return min === 0 ? 'just now' : formatRelativeMinutes(min)
}

export async function buildDashboard(
  ctx: AppContext,
): Promise<Out<typeof C.DashboardLive>> {
  const settings = await ctx.settings()
  const nowLocal = await ctx.nowLocal()
  const now = ctx.now()
  const service = await currentService(ctx)
  const roles = await activeRoles(ctx)

  const activeReports = await ctx.c.reports
    .find({ campusId: ctx.campusId, status: { $in: ['open', 'acknowledged'] } })
    .sort({ createdAt: -1 })
    .toArray()
  const activeHelp = await ctx.c.helpRequests
    .find({ campusId: ctx.campusId, status: { $in: [...ACTIVE_HELP] } })
    .sort({ createdAt: 1 })
    .toArray()
  const todayStart = `${datePart(nowLocal)}T00:00`
  const reportsToday = (
    await Promise.all(
      activeReports.map(
        async (r) => (await ctx.toLocal(r.createdAt)) >= todayStart,
      ),
    )
  ).filter(Boolean).length

  const outRoles: Out<typeof C.DashboardRole>[] = []
  const attention: Out<typeof C.AttentionItem>[] = []
  let doneSum = 0
  let totalSum = 0
  let rolesDone = 0
  let overdueTotal = 0

  if (service) {
    for (const role of roles) {
      const p = await roleProgress(ctx, service, role, settings, nowLocal)
      if (!p.items.length) continue
      const total = p.items.length
      doneSum += p.done
      totalSum += total
      overdueTotal += p.overdue.length
      const roleReports = activeReports.filter(
        (r) => r.roleId.equals(role._id) && r.serviceId.equals(service._id),
      )
      const phaseDone = (ph: Phase) =>
        p.items
          .filter((i) => i.phase === ph)
          .every((i) => p.run?.items[i.itemId]?.done)
      const currentPhase =
        PHASES.find(
          (ph) => p.items.some((i) => i.phase === ph) && !phaseDone(ph),
        ) ?? null
      const lastActivity = p.run?.lastActivityAt ?? null
      const noActivity = !p.run?.firstActivityAt
      const allDone = p.done === total
      if (allDone) rolesDone++

      let status: Out<typeof C.RoleStatus>
      let note: string
      if (activeHelp.some((h) => h.runId.equals(p.run?._id ?? role._id))) {
        status = 'attention'
        note = 'Asked for help'
      } else if (allDone) {
        status = 'done'
        note = p.run?.completedAt
          ? `Finished ${formatClock(await ctx.toLocal(p.run.completedAt))}`
          : 'Finished'
      } else if (p.overdue.length) {
        status = 'attention'
        note = `${p.overdue.length} required item${p.overdue.length > 1 ? 's' : ''} overdue`
      } else if (
        noActivity &&
        p.noActivityThreshold &&
        nowLocal >= p.noActivityThreshold
      ) {
        status = 'attention'
        note = 'No activity yet'
      } else if (noActivity) {
        status = 'not_started'
        note = 'No activity yet'
      } else {
        status = 'in_progress'
        note = `Active ${relativeInstant(now.getTime(), lastActivity!)}`
      }

      let phaseLabel: string
      if (allDone) phaseLabel = 'All phases'
      else if (noActivity) phaseLabel = 'Not started'
      else if (
        currentPhase &&
        currentPhase !== 'setup' &&
        phaseDone('setup') &&
        p.items
          .filter((i) => i.phase === currentPhase)
          .every((i) => !p.run?.items[i.itemId]?.done)
      )
        phaseLabel = `${PHASE_LABEL[PHASES[PHASES.indexOf(currentPhase) - 1]!]} done`
      else phaseLabel = `${PHASE_LABEL[currentPhase ?? 'setup']} phase`

      outRoles.push({
        roleId: role._id.toHexString(),
        runId: p.run?._id.toHexString() ?? null,
        name: role.name,
        color: role.color,
        pct: Math.round((p.done / total) * 100),
        doneCount: p.done,
        total,
        currentPhase,
        phaseLabel,
        status,
        lastActivityAt: lastActivity?.toISOString() ?? null,
        note,
        overdueRequired: p.overdue.length,
        openReports: roleReports.length,
      })

      if (p.overdue.length) {
        const first = p.overdue[0]!
        const late = -diffMinutes(
          nowLocal,
          itemDueLocal(first, service, settings)!,
        )
        attention.push({
          kind: 'overdue',
          severity: 'high',
          title: `${role.name} is behind`,
          detail:
            p.overdue.length === 1
              ? `${first.title} is ${late} min overdue`
              : `${p.overdue.length} required items overdue, starting with ${first.title}`,
          roleId: role._id.toHexString(),
          reportId: null,
          helpId: null,
          acknowledged: false,
        })
      } else if (noActivity && p.noActivityThreshold && !allDone) {
        const until = diffMinutes(nowLocal, p.noActivityThreshold)
        if (until <= 15) {
          attention.push({
            kind: 'no_activity',
            severity: until < 0 ? 'high' : 'medium',
            title: `${role.name} has not started`,
            detail:
              until < 0
                ? `Setup was due ${-until} min ago`
                : until === 0
                  ? 'Setup is due now'
                  : `Setup is due in ${until} min`,
            roleId: role._id.toHexString(),
            reportId: null,
            helpId: null,
            acknowledged: false,
          })
        }
      }
    }
  }

  const roleNames = new Map(roles.map((r) => [r._id.toHexString(), r.name]))
  for (const r of activeReports.slice(0, 10)) {
    attention.push({
      kind: 'report',
      severity: 'info',
      title: `Report from ${roleNames.get(r.roleId.toHexString()) ?? 'a role'}`,
      detail: `${r.text ?? 'Photo report'}${r.photoFileIds.length ? ' · photo attached' : ''}`,
      roleId: r.roleId.toHexString(),
      reportId: r._id.toHexString(),
      helpId: null,
      acknowledged: false,
    })
  }
  const sev = { high: 0, medium: 1, info: 2 }
  attention.sort((a, b) => sev[a.severity] - sev[b.severity])
  // Someone asking for help always comes first.
  const help = await helpOut(ctx, activeHelp)
  attention.unshift(
    ...help.map((h) => ({
      kind: 'help' as const,
      severity: 'high' as const,
      title: `${h.roleName} needs help`,
      detail: [
        helpSummary(h),
        h.acknowledgedBy ? `${h.acknowledgedBy} is on the way` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      roleId: h.roleId,
      reportId: null,
      helpId: h.id,
      acknowledged: h.status === 'acknowledged',
    })),
  )

  return {
    nowLocal,
    service: service ? serviceInfo(service, nowLocal, now, settings) : null,
    stats: {
      overallPct: totalSum ? Math.round((doneSum / totalSum) * 100) : 0,
      roleCount: outRoles.length,
      rolesDone,
      openReports: activeReports.length,
      reportsToday,
      overdueRequired: overdueTotal,
    },
    roles: outRoles,
    attention,
  }
}

/**
 * Minutes before its anchor (start, or end for Shutdown) that a run finished a
 * phase; negative = after. Null when the phase is empty or not finished.
 */
export async function phaseFinishedBefore(
  ctx: AppContext,
  run: RunDoc,
  items: TemplateItemDoc[],
  service: ServiceDoc,
  settings: Settings,
  phase: Phase,
): Promise<number | null> {
  const inPhase = items.filter((i) => i.phase === phase)
  if (!inPhase.length || !inPhase.every((i) => run.items[i.itemId]?.done))
    return null
  const finishedAt = new Date(
    Math.max(
      ...inPhase.map((i) => run.items[i.itemId]!.doneAt?.getTime() ?? 0),
    ),
  )
  const anchorLocal =
    phase === 'shutdown' ? effectiveEnd(service, settings) : service.startLocal
  return diffMinutes(await ctx.toLocal(finishedAt), anchorLocal)
}

// ---------------------------------------------------------------------------
// Trends: completion, setup timing and skipped steps across recent weeks.
// ---------------------------------------------------------------------------

export async function buildTrends(
  ctx: AppContext,
  weeks: number,
): Promise<Out<typeof C.Trends>> {
  const settings = await ctx.settings()
  const nowLocal = await ctx.nowLocal()
  const now = ctx.now()
  const from = `${datePart(addMinutes(nowLocal, -weeks * 7 * 24 * 60))}T00:00`
  const services = (
    await ctx.c.services
      .find({
        campusId: ctx.campusId,
        startLocal: { $gte: from, $lt: nowLocal },
      })
      .sort({ startLocal: 1 })
      .toArray()
  ).filter((s) => computeStatus(s, nowLocal, now, settings) === 'closed')
  const ids = services.map((s) => s._id)
  const [runs, reports, help, roles] = await Promise.all([
    ctx.c.runs.find({ serviceId: { $in: ids } }).toArray(),
    ctx.c.reports.find({ serviceId: { $in: ids } }).toArray(),
    ctx.c.helpRequests.find({ serviceId: { $in: ids } }).toArray(),
    ctx.c.roles
      .find({ campusId: ctx.campusId })
      .sort({ order: 1, name: 1 })
      .toArray(),
  ])

  const avg = (xs: number[]) =>
    xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null
  const outServices: Out<typeof C.TrendService>[] = []
  const rolePoints = new Map<string, Map<string, number>>()
  const roleSetup = new Map<string, number[]>()
  const skipped = new Map<
    string,
    Omit<Out<typeof C.TrendSkipped>, 'skipped' | 'of'> & {
      skipped: number
      of: number
    }
  >()

  for (const service of services) {
    const sid = service._id.toHexString()
    let done = 0
    let total = 0
    let setupWorst: number | null = null
    for (const run of runs.filter((r) => r.serviceId.equals(service._id))) {
      const role = roles.find((r) => r._id.equals(run.roleId))
      if (!role) continue
      const rid = role._id.toHexString()
      const { items, extraIds } = await runChecklist(ctx, role, run, service)
      if (!items.length) continue
      const runDone = items.filter((i) => run.items[i.itemId]?.done).length
      done += runDone
      total += items.length
      const points = rolePoints.get(rid) ?? new Map<string, number>()
      points.set(sid, Math.round((runDone / items.length) * 100))
      rolePoints.set(rid, points)
      const setup = await phaseFinishedBefore(
        ctx,
        run,
        items,
        service,
        settings,
        'setup',
      )
      if (setup !== null) {
        roleSetup.set(rid, [...(roleSetup.get(rid) ?? []), setup])
        setupWorst = setupWorst === null ? setup : Math.min(setupWorst, setup)
      }
      for (const item of items) {
        if (extraIds.has(item.itemId)) continue // one-off steps can't repeat
        const key = `${rid}:${item.itemId}`
        const s = skipped.get(key) ?? {
          roleId: rid,
          roleName: role.name,
          itemId: item.itemId,
          title: item.title,
          skipped: 0,
          of: 0,
        }
        s.title = item.title // latest wording
        s.of++
        if (!run.items[item.itemId]?.done) s.skipped++
        skipped.set(key, s)
      }
    }
    outServices.push({
      serviceId: sid,
      name: service.name,
      startLocal: service.startLocal,
      pct: total ? Math.round((done / total) * 100) : null,
      setupFinishedBeforeStartMin: setupWorst,
      reports: reports.filter((r) => r.serviceId.equals(service._id)).length,
      helpRequests: help.filter((h) => h.serviceId.equals(service._id)).length,
    })
  }

  const outRoles = roles
    .filter((r) => rolePoints.has(r._id.toHexString()))
    .map((r) => {
      const rid = r._id.toHexString()
      const points = rolePoints.get(rid)!
      return {
        roleId: rid,
        name: r.name,
        color: r.color,
        avgPct: avg([...points.values()]),
        avgSetupBeforeStartMin: avg(roleSetup.get(rid) ?? []),
        points: outServices.map((s) => ({
          serviceId: s.serviceId,
          pct: points.get(s.serviceId) ?? null,
        })),
      }
    })
  const pcts = outServices
    .map((s) => s.pct)
    .filter((p): p is number => p !== null)
  const setups = outServices
    .map((s) => s.setupFinishedBeforeStartMin)
    .filter((p): p is number => p !== null)
  return {
    weeks,
    fromLocal: from,
    nowLocal,
    summary: {
      services: outServices.length,
      avgPct: avg(pcts),
      avgSetupBeforeStartMin: avg(setups),
      reports: reports.length,
      helpRequests: help.length,
    },
    services: outServices,
    roles: outRoles,
    skipped: [...skipped.values()]
      .filter((s) => s.skipped > 0)
      .sort((a, b) => b.skipped / b.of - a.skipped / a.of || b.of - a.of)
      .slice(0, 10),
  }
}

// ---------------------------------------------------------------------------
// Recap (spec 4.2): the previous service day.
// ---------------------------------------------------------------------------

export async function buildRecap(
  ctx: AppContext,
  serviceId?: ObjectId,
): Promise<Out<typeof C.Recap>> {
  const settings = await ctx.settings()
  const nowLocal = await ctx.nowLocal()
  const now = ctx.now()
  let anchor: ServiceDoc | null
  if (serviceId) {
    anchor = await ctx.c.services.findOne({
      _id: serviceId,
      campusId: ctx.campusId,
    })
  } else {
    const past = await ctx.c.services
      .find({ campusId: ctx.campusId, startLocal: { $lt: nowLocal } })
      .sort({ startLocal: -1 })
      .limit(50)
      .toArray()
    anchor =
      past.find(
        (s) => computeStatus(s, nowLocal, now, settings) === 'closed',
      ) ?? null
  }
  const empty = {
    service: null,
    sameDayServices: 0,
    averagePct: 0,
    setupFinishedBeforeStartMin: null,
    mostSkipped: [],
    reportsRaised: 0,
    reportsResolved: 0,
    roles: [],
    runs: [],
  }
  if (!anchor) return empty

  const day = datePart(anchor.startLocal)
  const services = await ctx.c.services
    .find({
      campusId: ctx.campusId,
      startLocal: { $gte: `${day}T00:00`, $lte: `${day}T23:59` },
    })
    .sort({ startLocal: 1 })
    .toArray()
  const ids = services.map((s) => s._id)
  const runs = await ctx.c.runs.find({ serviceId: { $in: ids } }).toArray()
  const reports: ReportDoc[] = await ctx.c.reports
    .find({ serviceId: { $in: ids } })
    .toArray()
  const roles = await ctx.c.roles.find({ campusId: ctx.campusId }).toArray()
  const roleById = new Map(roles.map((r) => [r._id.toHexString(), r]))

  const skipped = new Map<
    string,
    {
      roleId: string
      roleName: string
      itemId: string
      title: string
      count: number
    }
  >()
  const perRole = new Map<
    string,
    {
      done: number
      total: number
      skipped: number
      finished: Record<Phase, number[]>
    }
  >()
  let setupWorst: number | null = null
  const outRuns: Out<typeof C.RecapRun>[] = []

  for (const run of runs) {
    const role = roleById.get(run.roleId.toHexString())
    const service = services.find((s) => s._id.equals(run.serviceId))!
    if (!role) continue
    const { items } = await runChecklist(ctx, role, run, service)
    const agg = perRole.get(role._id.toHexString()) ?? {
      done: 0,
      total: 0,
      skipped: 0,
      finished: { setup: [], service: [], shutdown: [] },
    }
    for (const item of items) {
      agg.total++
      if (run.items[item.itemId]?.done) {
        agg.done++
      } else {
        agg.skipped++
        const key = `${role._id.toHexString()}:${item.itemId}`
        const prev = skipped.get(key) ?? {
          roleId: role._id.toHexString(),
          roleName: role.name,
          itemId: item.itemId,
          title: item.title,
          count: 0,
        }
        prev.count++
        skipped.set(key, prev)
      }
    }
    for (const phase of PHASES) {
      const before = await phaseFinishedBefore(
        ctx,
        run,
        items,
        service,
        settings,
        phase,
      )
      if (before === null) continue
      agg.finished[phase].push(before)
      if (phase === 'setup')
        setupWorst = setupWorst === null ? before : Math.min(setupWorst, before)
    }
    perRole.set(role._id.toHexString(), agg)
    const runDone = items.filter((i) => run.items[i.itemId]?.done).length
    outRuns.push({
      runId: run._id.toHexString(),
      serviceId: service._id.toHexString(),
      serviceName: service.name,
      serviceStartLocal: service.startLocal,
      roleId: role._id.toHexString(),
      roleName: role.name,
      pct: items.length ? Math.round((runDone / items.length) * 100) : 0,
      closed: !!run.closedAt,
    })
  }
  outRuns.sort(
    (a, b) =>
      a.serviceStartLocal.localeCompare(b.serviceStartLocal) ||
      a.roleName.localeCompare(b.roleName),
  )

  const avg = (xs: number[]) =>
    xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null
  const outRoles = [...perRole.entries()].map(([roleId, a]) => ({
    roleId,
    name: roleById.get(roleId)!.name,
    pct: a.total ? Math.round((a.done / a.total) * 100) : 0,
    phaseFinishedMinutes: {
      setup: avg(a.finished.setup),
      service: avg(a.finished.service),
      shutdown: avg(a.finished.shutdown),
    },
    skipped: a.skipped,
    reports: reports.filter((r) => r.roleId.toHexString() === roleId).length,
  }))
  outRoles.sort((a, b) => a.name.localeCompare(b.name))
  const totalDone = [...perRole.values()].reduce((s, a) => s + a.done, 0)
  const totalAll = [...perRole.values()].reduce((s, a) => s + a.total, 0)

  return {
    service: map.service(
      anchor,
      computeStatus(anchor, nowLocal, now, settings),
    ),
    sameDayServices: services.length,
    averagePct: totalAll ? Math.round((totalDone / totalAll) * 100) : 0,
    setupFinishedBeforeStartMin: setupWorst,
    mostSkipped: [...skipped.values()]
      .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title))
      .slice(0, 5),
    reportsRaised: reports.length,
    reportsResolved: reports.filter((r) => r.status === 'resolved').length,
    roles: outRoles,
    runs: outRuns,
  }
}
