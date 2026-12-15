import { DEFAULT_SETTINGS } from '@runbook/contract'
import {
  addMinutes,
  combine,
  datePart,
  diffMinutes,
  formatClock,
  weekdayName,
  weekdayOf,
} from '@runbook/contract/time'
import type { ObjectId } from 'mongodb'
import type { RoleDoc, TemplateItemDoc } from '../db.ts'
import type { AppContext } from './context.ts'
import {
  hashPassword,
  newDeviceToken,
  newItemId,
  newSlug,
  sha256,
} from './crypto.ts'
import {
  createService,
  ensureRunsForService,
  generateFromRules,
} from './lifecycle.ts'

type ItemSpec = [
  title: string,
  details: string,
  required: boolean,
  due: number | null,
]
const ROLES: {
  name: string
  color: string
  setup: ItemSpec[]
  service: ItemSpec[]
  shutdown: ItemSpec[]
}[] = [
  {
    name: 'ProPresenter',
    color: '#7AA2FF',
    setup: [
      [
        'Power on Mac and confirm HDMI to projector',
        'Check that the output shows the Presenter display.',
        true,
        -45,
      ],
      [
        'Open today’s playlist',
        'Library > Sunday > current date. Check every slide loaded.',
        true,
        -40,
      ],
      [
        'Verify stage display on confidence monitor',
        'Stage layout should show clock and next slide.',
        false,
        -30,
      ],
      [
        'Test lower-third and scripture macros',
        'Fire each once, then clear to logo.',
        true,
        -20,
      ],
    ],
    service: [
      [
        'Run slides on cue from the Sunday plan',
        'Follow the service order in Planning Center.',
        true,
        null,
      ],
      ['Clear to logo during prayer and offering', '', false, null],
      [
        'Confirm sermon title slide is queued',
        'Queue it 5 minutes before the message.',
        true,
        null,
      ],
    ],
    shutdown: [
      ['Clear all layers and save the playlist', '', true, 15],
      [
        'Quit ProPresenter and shut down the Mac',
        'Wait for the display to go dark.',
        false,
        30,
      ],
    ],
  },
  {
    name: 'Sound',
    color: '#6EE7A8',
    setup: [
      [
        'Power on the console and amps',
        'Console first, then amps, in that order.',
        true,
        -50,
      ],
      [
        'Check wireless mic batteries',
        'All handhelds and bodypacks show 3 bars or more.',
        true,
        -40,
      ],
      [
        'Line check every input',
        'Talk through each mic and DI; watch the meters.',
        true,
        -30,
      ],
      ['Sound check with the band', '', true, -15],
    ],
    service: [
      ['Mute choir mics after the special', '', false, null],
      ['Record the sermon track', 'Arm track 32 on the recorder.', true, null],
    ],
    shutdown: [
      ['Charge all wireless mics', '', true, 20],
      ['Power down amps, then console', 'Reverse order of power on.', true, 30],
    ],
  },
  {
    name: 'Camera 1',
    color: '#F6C066',
    setup: [
      ['Power on and connect to switcher', '', true, -40],
      [
        'Focus and white balance check',
        'Zoom to the pulpit, focus, then set white balance on the card.',
        true,
        -30,
      ],
    ],
    service: [['Hold a wide shot during worship', '', false, null]],
    shutdown: [['Cap the lens and power off', '', true, 15]],
  },
  {
    name: 'Stream',
    color: '#C4A5FF',
    setup: [
      [
        'Start encoder 10 min early',
        'Start streaming to the test key and confirm 1080p.',
        true,
        -10,
      ],
      ['Check stream audio levels', '', true, -8],
      ['Post the stream link', '', false, -5],
    ],
    service: [['Watch chat for problems', '', false, null]],
    shutdown: [
      ['End the stream', '', true, 10],
      ['Back up the recording to the NAS', '', false, 30],
    ],
  },
  {
    name: 'Lighting',
    color: '#FF9A9A',
    setup: [
      ['Power on the dimmers and console', '', true, -25],
      ['Recall Sunday scene', 'Recall scene 3 and check the wash.', true, -20],
    ],
    service: [['Dim house lights for the message', '', false, null]],
    shutdown: [['Recall house-only scene', '', true, 10]],
  },
  {
    name: 'Lobby screens',
    color: '#5FD3D8',
    setup: [
      ['Power on lobby screens', 'Both TVs should show the loop.', true, -30],
      [
        'Load announcements loop',
        'Open Announcements and choose the dated folder.',
        true,
        -25,
      ],
    ],
    service: [['Switch to the countdown timer at 8:55', '', false, -5]],
    shutdown: [['Turn off lobby screens', '', true, 15]],
  },
]

export interface SeedResult {
  email: string
  password: string
  roleLinks: Record<string, string>
  stationToken: string
}

/** Demo data matching the mockups (spec M6). Only for empty installs. */
export async function seedDemo(
  ctx: AppContext,
  opts: {
    email?: string
    password?: string
    timezone?: string
    publicUrl?: string
  } = {},
): Promise<SeedResult> {
  if (await ctx.c.users.countDocuments({}))
    throw new Error(
      'This install already has admins; the demo seed only runs on an empty database.',
    )
  const email = opts.email ?? 'demo@example.org'
  const password = opts.password ?? 'runbook-demo'
  const now = ctx.now()
  await ctx.c.settings.insertOne({
    ...ctx.base({}),
    ...DEFAULT_SETTINGS,
    churchName: 'Riverside Church',
    timezone: opts.timezone ?? 'America/Indiana/Indianapolis',
    publicUrl: opts.publicUrl ?? 'http://localhost:3000',
  })
  ctx.invalidateSettings()
  const users = [
    { name: 'Alex Rivera', email, pw: password, must: false, disabled: false },
    {
      name: 'Kira',
      email: 'kira@example.org',
      pw: 'temporary-pass',
      must: false,
      disabled: false,
    },
    {
      name: 'Dana (worship leader)',
      email: 'dana@example.org',
      pw: 'temporary-pass',
      must: true,
      disabled: false,
    },
    {
      name: 'Former volunteer',
      email: 'old@example.org',
      pw: 'temporary-pass',
      must: false,
      disabled: true,
    },
  ]
  for (const u of users) {
    await ctx.c.users.insertOne(
      ctx.base({
        name: u.name,
        email: u.email,
        passwordHash: await hashPassword(u.pw),
        mustChangePassword: u.must,
        disabledAt: u.disabled ? now : null,
      }),
    )
  }

  const roles: { role: RoleDoc; items: TemplateItemDoc[] }[] = []
  for (const [order, spec] of ROLES.entries()) {
    const role: RoleDoc = ctx.base({
      name: spec.name,
      slug: spec.name.toLowerCase().replace(/\W+/g, '-'),
      color: spec.color,
      icon: 'checklist',
      order,
      archived: false,
      activeTemplateVersion: 7,
    })
    await ctx.c.roles.insertOne(role)
    const items: TemplateItemDoc[] = []
    for (const phase of ['setup', 'service', 'shutdown'] as const) {
      spec[phase].forEach(([title, details, required, due], i) =>
        items.push({
          itemId: newItemId(),
          phase,
          order: i,
          title,
          details: details || null,
          required,
          dueOffsetMin: due,
        }),
      )
    }
    await ctx.c.checklistTemplates.insertOne(
      ctx.base({ roleId: role._id, version: 7, publishedAt: now, items }),
    )
    roles.push({ role, items })
  }
  const pp = roles[0]!
  // A draft v8 for the editor screenshot.
  await ctx.c.checklistTemplates.insertOne(
    ctx.base({
      roleId: pp.role._id,
      version: 8,
      publishedAt: null,
      items: pp.items,
    }),
  )

  const item = (roleIdx: number, title: string) =>
    roles[roleIdx]!.items.find((i) => i.title === title)!
  await ctx.c.tips.insertMany([
    ctx.base({
      roleId: pp.role._id,
      itemId: item(0, 'Open today’s playlist').itemId,
      text: 'The playlist folder is now named by year: Sunday > 2026.',
      sourceReportId: null,
      archived: false,
    }),
    ctx.base({
      roleId: roles[5]!.role._id,
      itemId: item(5, 'Load announcements loop').itemId,
      text: 'Check the date on the folder name. Last week’s loop has caused mix-ups.',
      sourceReportId: null,
      archived: false,
    }),
  ])

  const attach = (roleIdx: number, title?: string) => ({
    roleId: roles[roleIdx]!.role._id,
    itemId: title ? item(roleIdx, title).itemId : null,
  })
  await ctx.c.training.insertMany([
    ctx.base({
      type: 'video' as const,
      title: 'Loading a playlist in ProPresenter',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      fileId: null,
      body: null,
      attachments: [attach(0), attach(0, 'Open today’s playlist')],
    }),
    ctx.base({
      type: 'markdown' as const,
      title: 'Stage display layouts explained',
      url: null,
      fileId: null,
      body: '## Stage display\n\n1. Open **Screens > Stage**.\n2. Choose the *Clock + Next* layout.\n3. Confirm the confidence monitor shows the next slide.',
      attachments: [attach(0, 'Verify stage display on confidence monitor')],
    }),
    ctx.base({
      type: 'video' as const,
      title: 'Wireless mic battery swap',
      url: 'https://vimeo.com/76979871',
      fileId: null,
      body: null,
      attachments: [attach(1, 'Check wireless mic batteries')],
    }),
    ctx.base({
      type: 'markdown' as const,
      title: 'Setting white balance on the card',
      url: null,
      fileId: null,
      body: 'Hold the grey card at the pulpit, zoom in until it fills the frame, then press **WB**.',
      attachments: [attach(2, 'Focus and white balance check')],
    }),
    ctx.base({
      type: 'markdown' as const,
      title: 'Restarting the encoder',
      url: null,
      fileId: null,
      body: 'Stop the stream, wait 10 seconds, then start it again. Confirm 1080p in the dashboard.',
      attachments: [attach(3)],
    }),
  ])

  // Services: last Sunday (closed, for Recap), today, and the recurring rules.
  const nowLocal = await ctx.nowLocal()
  const today = datePart(nowLocal)
  const lastSunday = addMinutes(
    combine(today, '00:00'),
    -((weekdayOf(nowLocal) || 7) * 24 * 60),
  )
  // Last Sunday plus seven earlier weeks, so Recap and Trends have history.
  const past: ObjectId[] = []
  const weeksAgo = new Map<string, number>()
  for (let w = 7; w >= 0; w--) {
    const day = datePart(addMinutes(lastSunday, -w * 7 * 24 * 60))
    for (const t of ['09:00', '11:00']) {
      const s = await createService(ctx, {
        name: `Sunday ${t === '09:00' ? '9:00' : '11:00'} AM`,
        startLocal: combine(day, t),
        endLocal: addMinutes(combine(day, t), 75),
      })
      past.push(s._id)
      weeksAgo.set(s._id.toHexString(), w)
    }
  }
  // Most of each Sunday got done; earlier weeks were a little rougher.
  for (const sid of past) {
    const w = weeksAgo.get(sid.toHexString())!
    const runs = await ctx.c.runs.find({ serviceId: sid }).toArray()
    for (const run of runs) {
      const r = roles.find((x) => x.role._id.equals(run.roleId))!
      const svc = (await ctx.c.services.findOne({ _id: sid }))!
      // Wall-clock offset from now to the service start, good enough for demo data.
      const startInstant = new Date(
        now.getTime() + diffMinutes(nowLocal, svc.startLocal) * 60_000,
      )
      const set: Record<string, unknown> = {}
      r.items.forEach((it, i) => {
        const skip =
          (r.role.name === 'Stream' && it.title.startsWith('Back up')) ||
          i % 7 === 6 ||
          (w > 0 && (i * 7 + w * 5 + r.role.name.length) % 13 < Math.min(w, 4))
        if (skip) return
        set[`items.${it.itemId}`] = {
          done: true,
          doneAt: new Date(
            startInstant.getTime() - (40 - i * 2 - w * 3) * 60_000,
          ),
          note: null,
          updatedAt: startInstant,
          deviceId: null,
        }
      })
      set.firstActivityAt = startInstant
      set.lastActivityAt = startInstant
      await ctx.c.runs.updateOne({ _id: run._id }, { $set: set })
    }
  }
  await ctx.c.services.updateMany(
    { _id: { $in: past } },
    { $set: { status: 'closed', closedAt: now } },
  )
  await ctx.c.runs.updateMany(
    { serviceId: { $in: past } },
    { $set: { closedAt: now } },
  )

  // Today: a service that starts in about 38 minutes.
  const start = addMinutes(nowLocal, 38)
  const liveStart =
    start.slice(0, 14) + (Number(start.slice(14)) < 30 ? '00' : '30')
  const live = await createService(ctx, {
    name: `${weekdayName(weekdayOf(liveStart))} ${formatClock(liveStart)}`,
    startLocal: liveStart,
    endLocal: null,
  })
  await ctx.c.services.updateOne(
    { _id: live._id },
    {
      $set: {
        endLocal: addMinutes(
          (await ctx.c.services.findOne({ _id: live._id }))!.startLocal,
          75,
        ),
      },
    },
  )
  await ensureRunsForService(ctx, live)
  const progress: Record<string, number> = {
    ProPresenter: 5,
    Sound: 6,
    'Camera 1': 1,
    Stream: 1,
    'Lobby screens': 5,
  }
  for (const { role, items } of roles) {
    const n = progress[role.name] ?? 0
    if (!n) continue
    const set: Record<string, unknown> = {}
    items.slice(0, n).forEach((it, i) => {
      set[`items.${it.itemId}`] = {
        done: true,
        doneAt: new Date(now.getTime() - (n - i) * 3 * 60_000),
        note: null,
        updatedAt: now,
        deviceId: null,
      }
    })
    set.firstActivityAt = new Date(now.getTime() - 25 * 60_000)
    set.lastActivityAt = new Date(
      now.getTime() - (role.name === 'Stream' ? 6 : 2) * 60_000,
    )
    if (n === items.length)
      set.completedAt = new Date(now.getTime() - 10 * 60_000)
    await ctx.c.runs.updateOne(
      { serviceId: live._id, roleId: role._id },
      { $set: set },
    )
  }

  const liveRuns = await ctx.c.runs.find({ serviceId: live._id }).toArray()
  const runFor = (i: number) =>
    liveRuns.find((r) => r.roleId.equals(roles[i]!.role._id))!
  const pastRuns = await ctx.c.runs.find({ serviceId: past[1]! }).toArray()
  const pastRunFor = (i: number) =>
    pastRuns.find((r) => r.roleId.equals(roles[i]!.role._id))!
  const mkReport = (
    i: number,
    title: string,
    text: string,
    status: 'open' | 'acknowledged' | 'resolved',
    when: Date,
    pastService = false,
  ) =>
    ctx.base({
      serviceId: pastService ? past[1]! : live._id,
      runId: (pastService ? pastRunFor(i) : runFor(i))._id,
      roleId: roles[i]!.role._id,
      itemId: item(i, title).itemId,
      text,
      photoFileIds: [],
      status,
      resolvedAt: status === 'resolved' ? when : null,
      resolution: status === 'resolved' ? 'Fixed and added a tip.' : null,
      tipId: null,
      source: { kind: 'link' as const, id: null },
    })
  await ctx.c.reports.insertMany([
    {
      ...mkReport(
        1,
        'Check wireless mic batteries',
        'Wireless mic 3 battery low. It cut out during sound check. Used mic 4 instead.',
        'open',
        now,
      ),
      createdAt: new Date(now.getTime() - 12 * 60_000),
    },
    {
      ...mkReport(
        2,
        'Focus and white balance check',
        'Tripod head is loose and the shot drifts down.',
        'open',
        now,
      ),
      createdAt: new Date(now.getTime() - 28 * 60_000),
    },
    mkReport(
      3,
      'Start encoder 10 min early',
      'Encoder dropped to 720p after launch. Restarting fixed it.',
      'acknowledged',
      now,
      true,
    ),
    mkReport(
      5,
      'Load announcements loop',
      'Loop file was last week’s version.',
      'resolved',
      now,
      true,
    ),
  ])

  await ctx.c.scheduleRules.insertMany([
    ctx.base({
      name: 'Sunday 9:00 AM',
      weekday: 0,
      startTime: '09:00',
      durationMin: 75,
      daysAhead: 14,
      active: true,
    }),
    ctx.base({
      name: 'Sunday 11:00 AM',
      weekday: 0,
      startTime: '11:00',
      durationMin: 75,
      daysAhead: 14,
      active: true,
    }),
    ctx.base({
      name: 'Wednesday Night Youth',
      weekday: 3,
      startTime: '18:30',
      durationMin: 90,
      daysAhead: 14,
      active: true,
    }),
  ])
  await generateFromRules(ctx)

  const roleLinks: Record<string, string> = {}
  for (const { role } of roles) {
    const slug = newSlug()
    await ctx.c.roleLinks.insertOne(
      ctx.base({ roleId: role._id, slug, revokedAt: null, uploadBytesUsed: 0 }),
    )
    roleLinks[role.name] = slug
  }
  const stationToken = newDeviceToken()
  const stations: [string, number[], number | null, string][] = [
    ['Media desk iPad', [0, 5], 0, stationToken],
    ['Sound booth iPad', [1, 3], 1, newDeviceToken()],
    ['Camera 1 iPad', [2], 2, newDeviceToken()],
    ['Green room iPad', [4], null, newDeviceToken()],
  ]
  for (const [name, idx, last, token] of stations) {
    await ctx.c.devices.insertOne(
      ctx.base({
        name,
        roleIds: idx.map((i) => roles[i]!.role._id),
        lastRoleId: last === null ? null : roles[last]!.role._id,
        tokenHash: sha256(token),
        pairedAt: now,
        lastSeenAt:
          name === 'Green room iPad'
            ? new Date(now.getTime() - 6 * 86_400_000)
            : now,
        revokedAt: null,
      }),
    )
  }
  return { email, password, roleLinks, stationToken }
}
