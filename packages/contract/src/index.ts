import { z } from 'zod'
import { isLocalDateTime, isValidTimeZone, LOCAL_TIME_RE } from './time.ts'

export * as time from './time.ts'

export const API_VERSION = 1

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export const Id = z.string().regex(/^[a-f0-9]{24}$/, 'Invalid id')
export const ItemId = z
  .string()
  .min(6)
  .max(40)
  .regex(/^[A-Za-z0-9_-]+$/)
/** Floating local date-time: `YYYY-MM-DDTHH:mm`, never with an offset or `Z`. */
export const LocalDateTime = z
  .string()
  .refine(isLocalDateTime, {
    message: 'Expected local date-time YYYY-MM-DDTHH:mm (no timezone)',
  })
  .meta({
    example: '2026-12-14T09:00',
    description: 'Floating local date-time, never converted to UTC',
  })
export const LocalTime = z
  .string()
  .regex(LOCAL_TIME_RE, 'Expected HH:mm')
  .meta({ example: '09:00' })
/** A real UTC instant, ISO 8601. */
export const Instant = z.string().meta({ format: 'date-time' })
export const TimeZone = z
  .string()
  .refine(isValidTimeZone, { message: 'Unknown IANA timezone' })
export const Phase = z.enum(['setup', 'service', 'shutdown'])
export type Phase = z.infer<typeof Phase>
export const PHASES: Phase[] = ['setup', 'service', 'shutdown']

export const ErrorBody = z.object({
  error: z.string(),
  message: z.string(),
  statusCode: z.number(),
})
export const Ok = z.object({ ok: z.literal(true) })
export const IdParams = z.object({ id: Id })

const Email = z
  .email()
  .max(200)
  .transform((s) => s.toLowerCase().trim())
const Password = z.string().min(8, 'Use at least 8 characters').max(200)
const Color = z.string().regex(/^#[0-9A-Fa-f]{6}$/)

// ---------------------------------------------------------------------------
// Server info and setup
// ---------------------------------------------------------------------------

export const ServerInfo = z.object({
  name: z.string(),
  product: z.literal('runbook'),
  version: z.string(),
  apiVersion: z.number(),
  minApiVersion: z.number(),
  setupRequired: z.boolean(),
  /** Accent color from Settings (branding), so every surface can use it. */
  brandColor: z.string(),
})

export const SetupBody = z.object({
  churchName: z.string().min(1).max(120),
  timezone: TimeZone,
  publicUrl: z.url(),
  admin: z.object({
    name: z.string().min(1).max(120),
    email: Email,
    password: Password,
  }),
})

// ---------------------------------------------------------------------------
// Users and auth
// ---------------------------------------------------------------------------

export const User = z.object({
  id: Id,
  name: z.string(),
  email: z.string(),
  mustChangePassword: z.boolean(),
  disabled: z.boolean(),
  createdAt: Instant,
})
export type User = z.infer<typeof User>

export const LoginBody = z.object({
  email: Email,
  password: z.string().min(1).max(200),
})
export const Me = z.object({ user: User, csrfToken: z.string() })
export const ChangePasswordBody = z.object({
  currentPassword: z.string().min(1),
  newPassword: Password,
})
export const CreateUserBody = z.object({
  name: z.string().min(1).max(120),
  email: Email,
  tempPassword: Password,
})
export const UpdateUserBody = z.object({
  name: z.string().min(1).max(120).optional(),
  disabled: z.boolean().optional(),
  tempPassword: Password.optional(),
})

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export const Settings = z.object({
  churchName: z.string().min(1).max(120),
  timezone: TimeZone,
  publicUrl: z.url(),
  brandColor: Color,
  defaultServiceLengthMin: z
    .number()
    .int()
    .min(5)
    .max(24 * 60),
  createAheadDays: z.number().int().min(1).max(90),
  autoCloseAfterMin: z
    .number()
    .int()
    .min(0)
    .max(7 * 24 * 60),
  reopenWindowHours: z.number().int().min(1).max(72),
  runnerWindowBeforeHours: z.number().int().min(0).max(72),
  runnerWindowAfterHours: z.number().int().min(0).max(72),
  kioskIdleResetMin: z.number().int().min(1).max(240),
  pairingCodeExpiryMin: z.number().int().min(1).max(120),
  noActivityWarningMin: z
    .number()
    .int()
    .min(0)
    .max(24 * 60),
  sessionLengthDays: z.number().int().min(1).max(365),
  maxPhotoMb: z.number().int().min(1).max(50),
  maxFileMb: z.number().int().min(1).max(500),
  linkUploadQuotaMb: z.number().int().min(1).max(10_000),
})
export type Settings = z.infer<typeof Settings>
export const UpdateSettingsBody = Settings.partial()

export const DEFAULT_SETTINGS: Omit<
  Settings,
  'churchName' | 'timezone' | 'publicUrl'
> = {
  brandColor: '#7AA2FF',
  defaultServiceLengthMin: 75,
  createAheadDays: 14,
  autoCloseAfterMin: 180,
  reopenWindowHours: 6,
  runnerWindowBeforeHours: 12,
  runnerWindowAfterHours: 6,
  kioskIdleResetMin: 10,
  pairingCodeExpiryMin: 10,
  noActivityWarningMin: 30,
  sessionLengthDays: 14,
  maxPhotoMb: 10,
  maxFileMb: 50,
  linkUploadQuotaMb: 200,
}

// ---------------------------------------------------------------------------
// Roles and templates
// ---------------------------------------------------------------------------

export const Role = z.object({
  id: Id,
  name: z.string(),
  slug: z.string(),
  color: z.string(),
  icon: z.string(),
  order: z.number(),
  archived: z.boolean(),
  activeTemplateVersion: z.number().nullable(),
  itemCount: z.number(),
  hasDraft: z.boolean(),
})
export type Role = z.infer<typeof Role>

export const CreateRoleBody = z.object({
  name: z.string().min(1).max(80),
  color: Color.optional(),
  icon: z.string().max(40).optional(),
})
export const UpdateRoleBody = z.object({
  name: z.string().min(1).max(80).optional(),
  color: Color.optional(),
  icon: z.string().max(40).optional(),
  order: z.number().int().optional(),
  archived: z.boolean().optional(),
})

export const TemplateItem = z.object({
  itemId: ItemId,
  phase: Phase,
  order: z.number().int(),
  title: z.string().min(1).max(200),
  details: z.string().max(4000).nullable(),
  required: z.boolean(),
  /** Minutes relative to the anchor (start for setup/service, end for shutdown). Negative = before. */
  dueOffsetMin: z
    .number()
    .int()
    .min(-24 * 60)
    .max(24 * 60)
    .nullable(),
})
export type TemplateItem = z.infer<typeof TemplateItem>

export const TemplateItemInput = TemplateItem.extend({
  itemId: ItemId.optional(),
  order: z.number().int().optional(),
  details: z.string().max(4000).nullable().optional(),
  dueOffsetMin: z
    .number()
    .int()
    .min(-24 * 60)
    .max(24 * 60)
    .nullable()
    .optional(),
})

export const Template = z.object({
  roleId: Id,
  version: z.number(),
  publishedAt: Instant.nullable(),
  items: z.array(TemplateItem),
})
export type Template = z.infer<typeof Template>

export const RoleTemplates = z.object({
  roleId: Id,
  live: Template.nullable(),
  draft: Template.nullable(),
})
export const PutTemplateBody = z.object({
  items: z.array(TemplateItemInput).max(500),
})

// ---------------------------------------------------------------------------
// Services and schedule
// ---------------------------------------------------------------------------

export const ServiceStatus = z.enum(['upcoming', 'live', 'closed'])
/** A step added to one role's checklist for one service only (spec 4.1, one-off steps). */
export const ExtraStep = TemplateItem.extend({ roleId: Id })
export type ExtraStep = z.infer<typeof ExtraStep>
export const ExtraStepInput = TemplateItemInput.extend({ roleId: Id })
export const PutExtraStepsBody = z.object({
  steps: z.array(ExtraStepInput).max(200),
})
export const Service = z.object({
  id: Id,
  name: z.string(),
  startLocal: LocalDateTime,
  endLocal: LocalDateTime.nullable(),
  scheduleRuleId: Id.nullable(),
  status: ServiceStatus,
  reopenUntil: Instant.nullable(),
  createdAt: Instant,
  extraSteps: z.array(ExtraStep),
})
export type Service = z.infer<typeof Service>

export const CreateServiceBody = z.object({
  name: z.string().min(1).max(120),
  startLocal: LocalDateTime,
  endLocal: LocalDateTime.nullable().optional(),
})
export const UpdateServiceBody = CreateServiceBody.partial()
export const ServiceList = z.object({
  nowLocal: LocalDateTime,
  services: z.array(Service),
})
export const ServiceListQuery = z.object({
  scope: z.enum(['upcoming', 'past', 'all']).default('all'),
  limit: z.coerce.number().int().min(1).max(500).default(100),
})

export const ScheduleRule = z.object({
  id: Id,
  name: z.string(),
  weekday: z.number().int().min(0).max(6),
  startTime: LocalTime,
  durationMin: z.number().int().nullable(),
  daysAhead: z.number().int(),
  active: z.boolean(),
})
export const CreateScheduleRuleBody = z.object({
  name: z.string().min(1).max(120),
  weekday: z.number().int().min(0).max(6),
  startTime: LocalTime,
  durationMin: z
    .number()
    .int()
    .min(5)
    .max(24 * 60)
    .nullable()
    .optional(),
  daysAhead: z.number().int().min(1).max(90).optional(),
  active: z.boolean().optional(),
})
export const UpdateScheduleRuleBody = CreateScheduleRuleBody.partial()

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

export const RunItemState = z.object({
  done: z.boolean(),
  doneAt: Instant.nullable(),
  note: z.string().nullable(),
  updatedAt: Instant,
})
export const PhaseStatus = z.enum(['not_started', 'in_progress', 'done'])
export const Run = z.object({
  id: Id,
  serviceId: Id,
  roleId: Id,
  templateVersion: z.number(),
  items: z.record(z.string(), RunItemState),
  phaseStatus: z.object({
    setup: PhaseStatus,
    service: PhaseStatus,
    shutdown: PhaseStatus,
  }),
  progress: z.object({ done: z.number(), total: z.number(), pct: z.number() }),
  firstActivityAt: Instant.nullable(),
  lastActivityAt: Instant.nullable(),
  completedAt: Instant.nullable(),
  closedAt: Instant.nullable(),
  reopenedAt: Instant.nullable(),
})
export type Run = z.infer<typeof Run>

// ---------------------------------------------------------------------------
// Tips, reports, training, files
// ---------------------------------------------------------------------------

export const Tip = z.object({
  id: Id,
  roleId: Id,
  itemId: ItemId,
  text: z.string(),
  sourceReportId: Id.nullable(),
  createdAt: Instant,
  archived: z.boolean(),
})
export const CreateTipBody = z.object({
  roleId: Id,
  itemId: ItemId,
  text: z.string().min(1).max(2000),
})
export const UpdateTipBody = z.object({
  text: z.string().min(1).max(2000).optional(),
  archived: z.boolean().optional(),
})
export const TipQuery = z.object({
  roleId: Id.optional(),
  itemId: ItemId.optional(),
})

export const ReportStatus = z.enum(['open', 'acknowledged', 'resolved'])
export const Report = z.object({
  id: Id,
  serviceId: Id,
  serviceName: z.string(),
  serviceStartLocal: LocalDateTime,
  runId: Id,
  roleId: Id,
  roleName: z.string(),
  itemId: ItemId,
  itemTitle: z.string(),
  itemDetails: z.string().nullable(),
  text: z.string().nullable(),
  photoFileIds: z.array(Id),
  status: ReportStatus,
  createdAt: Instant,
  resolvedAt: Instant.nullable(),
  resolution: z.string().nullable(),
  tipId: Id.nullable(),
})
export type Report = z.infer<typeof Report>
export const ReportQuery = z.object({
  status: z
    .enum(['open', 'acknowledged', 'resolved', 'active', 'all'])
    .default('active'),
  serviceId: Id.optional(),
  roleId: Id.optional(),
})
export const ReportList = z.object({
  reports: z.array(Report),
  counts: z.object({ active: z.number(), resolved: z.number() }),
})
export const UpdateReportBody = z.object({
  status: z.enum(['open', 'acknowledged']),
})
export const ResolveReportBody = z.object({
  resolution: z.string().max(2000).optional(),
  saveAsTip: z.boolean().optional(),
  tipText: z.string().min(1).max(2000).optional(),
})

export const TrainingType = z.enum(['video', 'file', 'markdown'])
export const TrainingAttachment = z.object({
  roleId: Id,
  itemId: ItemId.nullable(),
})
export const Training = z.object({
  id: Id,
  type: TrainingType,
  title: z.string(),
  url: z.string().nullable(),
  fileId: Id.nullable(),
  fileName: z.string().nullable(),
  body: z.string().nullable(),
  attachments: z.array(TrainingAttachment),
  createdAt: Instant,
})
export type Training = z.infer<typeof Training>
export const TrainingInput = z.object({
  type: TrainingType,
  title: z.string().min(1).max(200),
  url: z.url().nullable().optional(),
  fileId: Id.nullable().optional(),
  body: z.string().max(100_000).nullable().optional(),
  attachments: z.array(TrainingAttachment).max(100).optional(),
})
export const UpdateTrainingBody = TrainingInput.partial()
export const TrainingQuery = z.object({ roleId: Id.optional() })

export const FileMeta = z.object({
  id: Id,
  name: z.string(),
  mime: z.string(),
  size: z.number(),
  kind: z.enum(['photo', 'training']),
  createdAt: Instant,
})

// ---------------------------------------------------------------------------
// Devices (stations) and role links
// ---------------------------------------------------------------------------

export const Device = z.object({
  id: Id,
  name: z.string(),
  roleIds: z.array(Id),
  lastRoleId: Id.nullable(),
  pairedAt: Instant,
  lastSeenAt: Instant.nullable(),
  revokedAt: Instant.nullable(),
  online: z.boolean(),
})
export type Device = z.infer<typeof Device>
export const CreatePairingCodeBody = z.object({
  roleIds: z.array(Id).min(1).max(50),
  name: z.string().min(1).max(80).optional(),
})
export const PairingCode = z.object({
  code: z.string(),
  expiresAt: Instant,
  name: z.string().nullable(),
  roleIds: z.array(Id),
})
export const PairBody = z.object({ code: z.string().min(8).max(12) })
export const PairResult = z.object({ token: z.string(), device: Device })
export const UpdateDeviceBody = z.object({
  name: z.string().min(1).max(80).optional(),
  roleIds: z.array(Id).min(1).max(50).optional(),
})

export const RoleLink = z.object({
  id: Id,
  roleId: Id,
  slug: z.string(),
  url: z.string(),
  createdAt: Instant,
  revokedAt: Instant.nullable(),
  uploadBytesUsed: z.number(),
})
export const CreateRoleLinkBody = z.object({ roleId: Id })

// ---------------------------------------------------------------------------
// Runner (kiosk, phone, admin preview)
// ---------------------------------------------------------------------------

export const RunnerRole = z.object({
  id: Id,
  name: z.string(),
  color: z.string(),
  icon: z.string(),
})
export const Station = z.object({
  kind: z.enum(['device', 'link', 'admin']),
  name: z.string(),
  churchName: z.string(),
  roles: z.array(RunnerRole),
  lastRoleId: Id.nullable(),
  idleResetMin: z.number(),
})
// ---------------------------------------------------------------------------
// Help requests ("Need help" from a checklist)
// ---------------------------------------------------------------------------

export const HelpStatus = z.enum(['open', 'acknowledged', 'resolved'])
export const HelpRequest = z.object({
  id: Id,
  serviceId: Id,
  runId: Id,
  roleId: Id,
  roleName: z.string(),
  itemId: z.string().nullable(),
  itemTitle: z.string().nullable(),
  message: z.string().nullable(),
  status: HelpStatus,
  createdAt: Instant,
  acknowledgedAt: Instant.nullable(),
  /** The leader who said they're on the way. */
  acknowledgedBy: z.string().nullable(),
  resolvedAt: Instant.nullable(),
})
export type HelpRequest = z.infer<typeof HelpRequest>
export const CreateHelpBody = z.object({
  runId: Id,
  itemId: ItemId.nullable().optional(),
  message: z.string().max(300).nullable().optional(),
})
export const HelpQuery = z.object({
  status: z.enum(['active', 'all']).default('active'),
})

export const SetLastRoleBody = z.object({ roleId: Id })
export const RunnerQuery = z.object({ roleId: Id })

export const DueState = z.enum(['none', 'upcoming', 'soon', 'overdue', 'done'])
export const RunnerItem = TemplateItem.extend({
  dueLocal: LocalDateTime.nullable(),
  minutesUntilDue: z.number().nullable(),
  dueState: DueState,
  tips: z.array(Tip),
  trainingIds: z.array(Id),
  /** Added for this service only. */
  oneOff: z.boolean(),
})
export const RunnerServiceInfo = Service.extend({
  effectiveEndLocal: LocalDateTime,
  minutesUntilStart: z.number(),
  minutesUntilEnd: z.number(),
})
export const RunnerCurrent = z.object({
  nowLocal: LocalDateTime,
  role: RunnerRole,
  service: RunnerServiceInfo.nullable(),
  run: Run.nullable(),
  items: z.array(RunnerItem),
  training: z.array(Training),
  readOnly: z.boolean(),
  /** This run's open help request, if a volunteer asked for help. */
  help: HelpRequest.nullable(),
})
export type RunnerCurrent = z.infer<typeof RunnerCurrent>
export const PutRunItemBody = z.object({
  done: z.boolean(),
  note: z.string().max(1000).nullable().optional(),
})
export const PutRunItemResult = z.object({ run: Run })
export const RunItemParams = z.object({ runId: Id, itemId: ItemId })

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export const RoleStatus = z.enum([
  'not_started',
  'in_progress',
  'done',
  'attention',
])
export const DashboardRole = z.object({
  roleId: Id,
  runId: Id.nullable(),
  name: z.string(),
  color: z.string(),
  pct: z.number(),
  doneCount: z.number(),
  total: z.number(),
  currentPhase: Phase.nullable(),
  phaseLabel: z.string(),
  status: RoleStatus,
  lastActivityAt: Instant.nullable(),
  note: z.string(),
  overdueRequired: z.number(),
  openReports: z.number(),
})
export const AttentionItem = z.object({
  kind: z.enum(['help', 'overdue', 'no_activity', 'report']),
  severity: z.enum(['high', 'medium', 'info']),
  title: z.string(),
  detail: z.string(),
  roleId: Id.nullable(),
  reportId: Id.nullable(),
  helpId: Id.nullable(),
  /** Help requests: a leader already said they're on the way. */
  acknowledged: z.boolean(),
})
export const DashboardLive = z.object({
  nowLocal: LocalDateTime,
  service: RunnerServiceInfo.nullable(),
  stats: z.object({
    overallPct: z.number(),
    roleCount: z.number(),
    rolesDone: z.number(),
    openReports: z.number(),
    reportsToday: z.number(),
    overdueRequired: z.number(),
  }),
  roles: z.array(DashboardRole),
  attention: z.array(AttentionItem),
})
export type DashboardLive = z.infer<typeof DashboardLive>

export const RecapQuery = z.object({ serviceId: Id.optional() })
export const RecapRole = z.object({
  roleId: Id,
  name: z.string(),
  pct: z.number(),
  phaseFinishedMinutes: z.object({
    setup: z.number().nullable(),
    service: z.number().nullable(),
    shutdown: z.number().nullable(),
  }),
  skipped: z.number(),
  reports: z.number(),
})
/** One role's run in a recapped service, so an admin can reopen just that run. */
export const RecapRun = z.object({
  runId: Id,
  serviceId: Id,
  serviceName: z.string(),
  serviceStartLocal: LocalDateTime,
  roleId: Id,
  roleName: z.string(),
  pct: z.number(),
  closed: z.boolean(),
})
export const Recap = z.object({
  service: Service.nullable(),
  sameDayServices: z.number(),
  averagePct: z.number(),
  /** Minutes before start the last role finished Setup (positive = before start). */
  setupFinishedBeforeStartMin: z.number().nullable(),
  mostSkipped: z.array(
    z.object({
      roleId: Id,
      roleName: z.string(),
      itemId: z.string(),
      title: z.string(),
      count: z.number(),
    }),
  ),
  reportsRaised: z.number(),
  reportsResolved: z.number(),
  roles: z.array(RecapRole),
  runs: z.array(RecapRun),
})
export type Recap = z.infer<typeof Recap>

export const TrendsQuery = z.object({
  weeks: z.coerce.number().int().min(2).max(52).default(8),
})
export const TrendService = z.object({
  serviceId: Id,
  name: z.string(),
  startLocal: LocalDateTime,
  /** Checked steps over all steps, across every role. Null with no runs. */
  pct: z.number().nullable(),
  /** The last role to finish Setup, in minutes before start (negative = after). */
  setupFinishedBeforeStartMin: z.number().nullable(),
  reports: z.number(),
  helpRequests: z.number(),
})
export const TrendRole = z.object({
  roleId: Id,
  name: z.string(),
  color: z.string(),
  avgPct: z.number().nullable(),
  avgSetupBeforeStartMin: z.number().nullable(),
  /** One point per service in `services`, in the same order. */
  points: z.array(z.object({ serviceId: Id, pct: z.number().nullable() })),
})
export const TrendSkipped = z.object({
  roleId: Id,
  roleName: z.string(),
  itemId: z.string(),
  title: z.string(),
  /** Services where the step was left unchecked… */
  skipped: z.number(),
  /** …out of the services where it was on the checklist. */
  of: z.number(),
})
export const Trends = z.object({
  weeks: z.number(),
  fromLocal: LocalDateTime,
  nowLocal: LocalDateTime,
  summary: z.object({
    services: z.number(),
    avgPct: z.number().nullable(),
    avgSetupBeforeStartMin: z.number().nullable(),
    reports: z.number(),
    helpRequests: z.number(),
  }),
  services: z.array(TrendService),
  roles: z.array(TrendRole),
  skipped: z.array(TrendSkipped),
})
export type Trends = z.infer<typeof Trends>

export const ExportQuery = z.object({
  format: z.enum(['json', 'csv']).default('json'),
  dataset: z
    .enum(['all', 'services', 'runs', 'reports', 'roles', 'tips', 'training'])
    .default('all'),
})

// ---------------------------------------------------------------------------
// Web push (leaders' devices). Standard Web Push with VAPID keys generated by
// the server; no third-party account. Delivery goes through the browser
// maker's push relay, as for every web app.
// ---------------------------------------------------------------------------

export const PushPrefs = z.object({
  /** A volunteer tapped "Need help". */
  help: z.boolean(),
  /** A new problem report. */
  report: z.boolean(),
  /** A role is behind or hasn't started by its deadline. */
  behind: z.boolean(),
})
export type PushPrefs = z.infer<typeof PushPrefs>
export const PushConfig = z.object({ publicKey: z.string() })
const PushEndpoint = z.url({ protocol: /^https$/ }).max(2000)
export const PushSubscriptionInput = z.object({
  endpoint: PushEndpoint,
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
  }),
})
export const SavePushBody = z.object({
  subscription: PushSubscriptionInput,
  prefs: PushPrefs,
  label: z.string().max(80).optional(),
})
export const PushEndpointBody = z.object({ endpoint: PushEndpoint })
export const PushDevice = z.object({
  endpoint: z.string(),
  prefs: PushPrefs,
  label: z.string(),
  createdAt: Instant,
  lastSuccessAt: Instant.nullable(),
})
export const PushDeviceLookup = z.object({ device: PushDevice.nullable() })
export const PushTestResult = z.object({ delivered: z.boolean() })

// ---------------------------------------------------------------------------
// Realtime events (SSE payloads)
// ---------------------------------------------------------------------------

export const RealtimeEvent = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('run.updated'),
    runId: Id,
    roleId: Id,
    serviceId: Id,
  }),
  z.object({ type: z.literal('report.changed'), reportId: Id, roleId: Id }),
  z.object({ type: z.literal('help.changed'), helpId: Id, roleId: Id }),
  z.object({ type: z.literal('service.changed'), serviceId: Id }),
  z.object({ type: z.literal('template.published'), roleId: Id }),
  z.object({ type: z.literal('roles.changed') }),
  z.object({ type: z.literal('station.changed'), deviceId: Id }),
  z.object({ type: z.literal('training.changed') }),
  z.object({ type: z.literal('settings.changed') }),
])
export type RealtimeEvent = z.infer<typeof RealtimeEvent>
