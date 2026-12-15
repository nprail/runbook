import { MongoClient, type Collection, type Db, type ObjectId } from 'mongodb'
import type { Phase, Settings } from '@runbook/contract'

interface Base {
  _id: ObjectId
  campusId: ObjectId
  createdAt: Date
  updatedAt: Date
}

export interface UserDoc extends Base {
  name: string
  email: string
  passwordHash: string
  mustChangePassword: boolean
  disabledAt: Date | null
}

export interface SessionDoc {
  _id: ObjectId
  tokenHash: string
  userId: ObjectId
  csrfToken: string
  createdAt: Date
  expiresAt: Date
}

export interface CampusDoc {
  _id: ObjectId
  name: string
  createdAt: Date
}

export interface SettingsDoc extends Base, Settings {}

export interface RoleDoc extends Base {
  name: string
  slug: string
  color: string
  icon: string
  order: number
  archived: boolean
  activeTemplateVersion: number | null
}

export interface TemplateItemDoc {
  itemId: string
  phase: Phase
  order: number
  title: string
  details: string | null
  required: boolean
  dueOffsetMin: number | null
}

export interface TemplateDoc extends Base {
  roleId: ObjectId
  version: number
  publishedAt: Date | null
  items: TemplateItemDoc[]
}

export interface TipDoc extends Base {
  roleId: ObjectId
  itemId: string
  text: string
  sourceReportId: ObjectId | null
  archived: boolean
}

export type ServiceStatus = 'upcoming' | 'live' | 'closed'
export interface ServiceDoc extends Base {
  name: string
  startLocal: string
  endLocal: string | null
  scheduleRuleId: ObjectId | null
  status: ServiceStatus
  /** Set when an admin closed it by hand, so the scheduler does not flip it back. */
  closedAt: Date | null
  reopenUntil: Date | null
  /** One-off steps for this service only, per role. Missing on older documents. */
  extraSteps?: ExtraStepDoc[]
}

export interface ExtraStepDoc extends TemplateItemDoc {
  roleId: ObjectId
}

export interface RunItemStateDoc {
  done: boolean
  doneAt: Date | null
  note: string | null
  updatedAt: Date
  deviceId: ObjectId | null
}

export interface RunDoc extends Base {
  serviceId: ObjectId
  roleId: ObjectId
  templateVersion: number
  items: Record<string, RunItemStateDoc>
  firstActivityAt: Date | null
  lastActivityAt: Date | null
  completedAt: Date | null
  closedAt: Date | null
  reopenedAt: Date | null
  reopenedBy: ObjectId | null
}

export interface ReportDoc extends Base {
  serviceId: ObjectId
  runId: ObjectId
  roleId: ObjectId
  itemId: string
  text: string | null
  photoFileIds: ObjectId[]
  status: 'open' | 'acknowledged' | 'resolved'
  resolvedAt: Date | null
  resolution: string | null
  tipId: ObjectId | null
  source: { kind: 'device' | 'link' | 'admin'; id: ObjectId | null }
}

export interface HelpRequestDoc extends Base {
  serviceId: ObjectId
  runId: ObjectId
  roleId: ObjectId
  itemId: string | null
  message: string | null
  status: 'open' | 'acknowledged' | 'resolved'
  acknowledgedAt: Date | null
  acknowledgedBy: { id: ObjectId; name: string } | null
  resolvedAt: Date | null
  resolvedBy: 'volunteer' | 'admin' | null
  source: { kind: 'device' | 'link' | 'admin'; id: ObjectId | null }
}

export interface PushSubscriptionDoc extends Base {
  userId: ObjectId
  endpoint: string
  keys: { p256dh: string; auth: string }
  prefs: { help: boolean; report: boolean; behind: boolean }
  label: string
  lastSuccessAt: Date | null
  failures: number
}

/** Push notices already sent, so the scheduler doesn't repeat them. */
export interface PushLogDoc {
  _id: string
  at: Date
}

export interface TrainingDoc extends Base {
  type: 'video' | 'file' | 'markdown'
  title: string
  url: string | null
  fileId: ObjectId | null
  body: string | null
  attachments: { roleId: ObjectId; itemId: string | null }[]
}

export interface DeviceDoc extends Base {
  name: string
  roleIds: ObjectId[]
  lastRoleId: ObjectId | null
  tokenHash: string
  pairedAt: Date
  lastSeenAt: Date | null
  revokedAt: Date | null
}

export interface PairingCodeDoc {
  _id: ObjectId
  campusId: ObjectId
  pairingCodeHash: string
  roleIds: ObjectId[]
  name: string | null
  createdAt: Date
  expiresAt: Date
}

export interface RoleLinkDoc extends Base {
  roleId: ObjectId
  slug: string
  revokedAt: Date | null
  uploadBytesUsed: number
}

export interface ScheduleRuleDoc extends Base {
  name: string
  weekday: number
  startTime: string
  durationMin: number | null
  daysAhead: number
  active: boolean
}

export interface FileDoc extends Base {
  name: string
  mime: string
  size: number
  kind: 'photo' | 'training'
  path: string
  /** Roles allowed to read the file from runner credentials (training files). */
  roleScope: ObjectId[] | 'all' | null
}

export interface AuditDoc {
  _id: ObjectId
  campusId: ObjectId
  at: Date
  actor: {
    kind: 'user' | 'device' | 'link' | 'system' | 'cli'
    id: ObjectId | null
    label: string
  }
  action: string
  target: { kind: string; id: ObjectId | null }
  data: Record<string, unknown>
}

export interface Collections {
  campuses: Collection<CampusDoc>
  settings: Collection<SettingsDoc>
  users: Collection<UserDoc>
  sessions: Collection<SessionDoc>
  roles: Collection<RoleDoc>
  checklistTemplates: Collection<TemplateDoc>
  tips: Collection<TipDoc>
  services: Collection<ServiceDoc>
  runs: Collection<RunDoc>
  reports: Collection<ReportDoc>
  helpRequests: Collection<HelpRequestDoc>
  pushSubscriptions: Collection<PushSubscriptionDoc>
  pushLog: Collection<PushLogDoc>
  training: Collection<TrainingDoc>
  devices: Collection<DeviceDoc>
  pairingCodes: Collection<PairingCodeDoc>
  roleLinks: Collection<RoleLinkDoc>
  scheduleRules: Collection<ScheduleRuleDoc>
  files: Collection<FileDoc>
  auditLog: Collection<AuditDoc>
}

export interface Database {
  client: MongoClient
  db: Db
  c: Collections
}

export async function connect(url: string): Promise<Database> {
  const client = new MongoClient(url, { ignoreUndefined: true })
  await client.connect()
  const db = client.db()
  return { client, db, c: collections(db) }
}

export function collections(db: Db): Collections {
  return {
    campuses: db.collection('campuses'),
    settings: db.collection('settings'),
    users: db.collection('users'),
    sessions: db.collection('sessions'),
    roles: db.collection('roles'),
    checklistTemplates: db.collection('checklistTemplates'),
    tips: db.collection('tips'),
    services: db.collection('services'),
    runs: db.collection('runs'),
    reports: db.collection('reports'),
    helpRequests: db.collection('helpRequests'),
    pushSubscriptions: db.collection('pushSubscriptions'),
    pushLog: db.collection('pushLog'),
    training: db.collection('training'),
    devices: db.collection('devices'),
    pairingCodes: db.collection('pairingCodes'),
    roleLinks: db.collection('roleLinks'),
    scheduleRules: db.collection('scheduleRules'),
    files: db.collection('files'),
    auditLog: db.collection('auditLog'),
  }
}

export async function ensureIndexes(c: Collections): Promise<void> {
  await Promise.all([
    c.users.createIndex({ email: 1 }, { unique: true }),
    c.sessions.createIndex({ tokenHash: 1 }, { unique: true }),
    c.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.roles.createIndex({ campusId: 1, order: 1 }),
    c.checklistTemplates.createIndex(
      { roleId: 1, version: 1 },
      { unique: true },
    ),
    c.tips.createIndex({ roleId: 1, itemId: 1 }),
    c.services.createIndex({ campusId: 1, startLocal: 1 }),
    c.services.createIndex({ scheduleRuleId: 1, startLocal: 1 }),
    c.runs.createIndex({ serviceId: 1, roleId: 1 }, { unique: true }),
    c.reports.createIndex({ status: 1, createdAt: -1 }),
    c.reports.createIndex({ serviceId: 1 }),
    c.helpRequests.createIndex({ runId: 1, status: 1 }),
    c.helpRequests.createIndex({ status: 1, createdAt: -1 }),
    c.pushSubscriptions.createIndex({ endpoint: 1 }, { unique: true }),
    c.pushSubscriptions.createIndex({ userId: 1 }),
    c.pushLog.createIndex({ at: 1 }, { expireAfterSeconds: 7 * 24 * 3600 }),
    c.devices.createIndex({ tokenHash: 1 }, { unique: true }),
    c.pairingCodes.createIndex({ pairingCodeHash: 1 }, { unique: true }),
    c.pairingCodes.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.roleLinks.createIndex({ slug: 1 }, { unique: true }),
    c.auditLog.createIndex({ at: -1 }),
  ])
}
