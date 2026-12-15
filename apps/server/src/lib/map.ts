import type { z } from 'zod'
import type * as C from '@runbook/contract'
import type {
  DeviceDoc,
  FileDoc,
  ReportDoc,
  RoleDoc,
  RoleLinkDoc,
  RunDoc,
  ScheduleRuleDoc,
  ServiceDoc,
  TemplateDoc,
  TemplateItemDoc,
  TipDoc,
  TrainingDoc,
  UserDoc,
} from '../db.ts'
import { PHASES, type Phase } from '@runbook/contract'

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)
type Out<T extends z.ZodType> = z.infer<T>

export function user(u: UserDoc): Out<typeof C.User> {
  return {
    id: u._id.toHexString(),
    name: u.name,
    email: u.email,
    mustChangePassword: u.mustChangePassword,
    disabled: !!u.disabledAt,
    createdAt: u.createdAt.toISOString(),
  }
}

export function role(
  r: RoleDoc,
  extra: { itemCount: number; hasDraft: boolean },
): Out<typeof C.Role> {
  return {
    id: r._id.toHexString(),
    name: r.name,
    slug: r.slug,
    color: r.color,
    icon: r.icon,
    order: r.order,
    archived: r.archived,
    activeTemplateVersion: r.activeTemplateVersion,
    ...extra,
  }
}

export function runnerRole(r: RoleDoc): Out<typeof C.RunnerRole> {
  return { id: r._id.toHexString(), name: r.name, color: r.color, icon: r.icon }
}

export function templateItem(i: TemplateItemDoc): Out<typeof C.TemplateItem> {
  return {
    itemId: i.itemId,
    phase: i.phase,
    order: i.order,
    title: i.title,
    details: i.details ?? null,
    required: i.required,
    dueOffsetMin: i.dueOffsetMin ?? null,
  }
}

export function sortItems<T extends { phase: Phase; order: number }>(
  items: T[],
): T[] {
  return [...items].sort(
    (a, b) =>
      PHASES.indexOf(a.phase) - PHASES.indexOf(b.phase) || a.order - b.order,
  )
}

export function template(t: TemplateDoc): Out<typeof C.Template> {
  return {
    roleId: t.roleId.toHexString(),
    version: t.version,
    publishedAt: iso(t.publishedAt),
    items: sortItems(t.items).map(templateItem),
  }
}

export function service(
  s: ServiceDoc,
  status: ServiceDoc['status'] = s.status,
): Out<typeof C.Service> {
  return {
    id: s._id.toHexString(),
    name: s.name,
    startLocal: s.startLocal,
    endLocal: s.endLocal,
    scheduleRuleId: s.scheduleRuleId?.toHexString() ?? null,
    status,
    reopenUntil: iso(s.reopenUntil),
    createdAt: s.createdAt.toISOString(),
    extraSteps: sortItems(s.extraSteps ?? []).map((x) => ({
      ...templateItem(x),
      roleId: x.roleId.toHexString(),
    })),
  }
}

export function scheduleRule(r: ScheduleRuleDoc): Out<typeof C.ScheduleRule> {
  return {
    id: r._id.toHexString(),
    name: r.name,
    weekday: r.weekday,
    startTime: r.startTime,
    durationMin: r.durationMin,
    daysAhead: r.daysAhead,
    active: r.active,
  }
}

export function run(r: RunDoc, items: TemplateItemDoc[]): Out<typeof C.Run> {
  const phaseStatus = {
    setup: 'not_started',
    service: 'not_started',
    shutdown: 'not_started',
  } as Record<Phase, 'not_started' | 'in_progress' | 'done'>
  let done = 0
  for (const phase of PHASES) {
    const inPhase = items.filter((i) => i.phase === phase)
    const d = inPhase.filter((i) => r.items[i.itemId]?.done).length
    done += d
    phaseStatus[phase] =
      inPhase.length === 0
        ? 'done'
        : d === inPhase.length
          ? 'done'
          : d > 0
            ? 'in_progress'
            : 'not_started'
  }
  const total = items.length
  const outItems: Out<typeof C.Run>['items'] = {}
  for (const [k, v] of Object.entries(r.items)) {
    outItems[k] = {
      done: v.done,
      doneAt: iso(v.doneAt),
      note: v.note ?? null,
      updatedAt: v.updatedAt.toISOString(),
    }
  }
  return {
    id: r._id.toHexString(),
    serviceId: r.serviceId.toHexString(),
    roleId: r.roleId.toHexString(),
    templateVersion: r.templateVersion,
    items: outItems,
    phaseStatus,
    progress: {
      done,
      total,
      pct: total ? Math.round((done / total) * 100) : 0,
    },
    firstActivityAt: iso(r.firstActivityAt),
    lastActivityAt: iso(r.lastActivityAt),
    completedAt: iso(r.completedAt),
    closedAt: iso(r.closedAt),
    reopenedAt: iso(r.reopenedAt),
  }
}

export function tip(t: TipDoc): Out<typeof C.Tip> {
  return {
    id: t._id.toHexString(),
    roleId: t.roleId.toHexString(),
    itemId: t.itemId,
    text: t.text,
    sourceReportId: t.sourceReportId?.toHexString() ?? null,
    createdAt: t.createdAt.toISOString(),
    archived: t.archived,
  }
}

export function report(
  r: ReportDoc,
  ctx: {
    serviceName: string
    serviceStartLocal: string
    roleName: string
    itemTitle: string
    itemDetails: string | null
  },
): Out<typeof C.Report> {
  return {
    id: r._id.toHexString(),
    serviceId: r.serviceId.toHexString(),
    runId: r.runId.toHexString(),
    roleId: r.roleId.toHexString(),
    itemId: r.itemId,
    text: r.text,
    photoFileIds: r.photoFileIds.map((p) => p.toHexString()),
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    resolvedAt: iso(r.resolvedAt),
    resolution: r.resolution,
    tipId: r.tipId?.toHexString() ?? null,
    ...ctx,
  }
}

export function training(
  t: TrainingDoc,
  fileName: string | null,
): Out<typeof C.Training> {
  return {
    id: t._id.toHexString(),
    type: t.type,
    title: t.title,
    url: t.url,
    fileId: t.fileId?.toHexString() ?? null,
    fileName,
    body: t.body,
    attachments: t.attachments.map((a) => ({
      roleId: a.roleId.toHexString(),
      itemId: a.itemId,
    })),
    createdAt: t.createdAt.toISOString(),
  }
}

export function file(f: FileDoc): Out<typeof C.FileMeta> {
  return {
    id: f._id.toHexString(),
    name: f.name,
    mime: f.mime,
    size: f.size,
    kind: f.kind,
    createdAt: f.createdAt.toISOString(),
  }
}

export const ONLINE_WINDOW_MS = 2 * 60_000

export function device(d: DeviceDoc, now: Date): Out<typeof C.Device> {
  return {
    id: d._id.toHexString(),
    name: d.name,
    roleIds: d.roleIds.map((r) => r.toHexString()),
    lastRoleId: d.lastRoleId?.toHexString() ?? null,
    pairedAt: d.pairedAt.toISOString(),
    lastSeenAt: iso(d.lastSeenAt),
    revokedAt: iso(d.revokedAt),
    online:
      !d.revokedAt &&
      !!d.lastSeenAt &&
      now.getTime() - d.lastSeenAt.getTime() < ONLINE_WINDOW_MS,
  }
}

export function roleLink(
  l: RoleLinkDoc,
  publicUrl: string,
): Out<typeof C.RoleLink> {
  return {
    id: l._id.toHexString(),
    roleId: l.roleId.toHexString(),
    slug: l.slug,
    url: `${publicUrl.replace(/\/+$/, '')}/r/${l.slug}`,
    createdAt: l.createdAt.toISOString(),
    revokedAt: iso(l.revokedAt),
    uploadBytesUsed: l.uploadBytesUsed,
  }
}
