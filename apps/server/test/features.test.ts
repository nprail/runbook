import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { generateVAPIDKeys } from 'web-push'
import type { Notice } from '../src/lib/context.ts'
import { Push, type Sender } from '../src/lib/push.ts'
import {
  Client,
  createRole,
  expectOk,
  makeHarness,
  setupAdmin,
  type Harness,
} from './helpers.ts'

let h: Harness
let admin: Client
let pp: { id: string; itemIds: string[] }
let sound: { id: string; itemIds: string[] }
let service: { id: string }

beforeEach(async () => {
  h = await makeHarness() // 8:00 AM local, Mon Dec 14 2026
  admin = await setupAdmin(h)
  pp = await createRole(admin, 'ProPresenter', [
    ['setup', 'Power on Mac', true, -45],
    ['service', 'Run slides', true, null],
    ['shutdown', 'Save playlist', true, 15],
  ])
  sound = await createRole(admin, 'Sound', [
    ['setup', 'Check mic batteries', true, -30],
  ])
  service = expectOk(
    await admin.post('/api/v1/services', {
      name: 'Christmas Eve',
      startLocal: '2026-12-14T09:00',
      endLocal: '2026-12-14T10:15',
    }),
  )
})
afterEach(async () => {
  await h.close()
})

async function linkClient(roleId: string) {
  const link = expectOk(await admin.post('/api/v1/role-links', { roleId }))
  const c = new Client(h.app)
  c.headers['x-role-link'] = link.slug
  return c
}
const current = async (c: Client, roleId: string) =>
  expectOk(await c.get(`/api/v1/runner/current?roleId=${roleId}`))

describe('one-off steps', () => {
  it('adds steps to one role for one service only', async () => {
    const svc = expectOk(
      await admin.put(`/api/v1/services/${service.id}/steps`, {
        steps: [
          {
            roleId: pp.id,
            phase: 'setup',
            title: 'Load the candlelight lyrics',
            required: true,
            dueOffsetMin: -20,
          },
        ],
      }),
    )
    expect(svc.extraSteps).toHaveLength(1)
    const stepId = svc.extraSteps[0].itemId

    const c = await linkClient(pp.id)
    const cur = await current(c, pp.id)
    // Sorted after the template's Setup steps, before Service.
    expect(cur.items.map((i: { title: string }) => i.title)).toEqual([
      'Power on Mac',
      'Load the candlelight lyrics',
      'Run slides',
      'Save playlist',
    ])
    expect(cur.items[1]).toMatchObject({
      oneOff: true,
      dueLocal: '2026-12-14T08:40',
    })
    expect(cur.items[0].oneOff).toBe(false)
    expect(cur.run.progress.total).toBe(4)

    // It can be checked, and counts on the dashboard.
    expectOk(
      await c.put(`/api/v1/runner/runs/${cur.run.id}/items/${stepId}`, {
        done: true,
      }),
    )
    const dash = expectOk(await admin.get('/api/v1/dashboard/live'))
    const role = dash.roles.find(
      (r: { name: string }) => r.name === 'ProPresenter',
    )
    expect(role).toMatchObject({ doneCount: 1, total: 4 })

    // Other roles and other services are untouched.
    const s = await current(await linkClient(sound.id), sound.id)
    expect(s.items).toHaveLength(1)
    const next = expectOk(
      await admin.post('/api/v1/services', {
        name: 'Next week',
        startLocal: '2026-12-21T09:00',
      }),
    )
    expect(next.extraSteps).toEqual([])
  })

  it('keeps step ids when editing and refuses closed services', async () => {
    const first = expectOk(
      await admin.put(`/api/v1/services/${service.id}/steps`, {
        steps: [
          {
            roleId: pp.id,
            phase: 'service',
            title: 'Candles',
            required: false,
          },
        ],
      }),
    )
    const id = first.extraSteps[0].itemId
    const second = expectOk(
      await admin.put(`/api/v1/services/${service.id}/steps`, {
        steps: [
          {
            itemId: id,
            roleId: pp.id,
            phase: 'service',
            title: 'Candles lit',
            required: false,
          },
        ],
      }),
    )
    expect(second.extraSteps[0]).toMatchObject({
      itemId: id,
      title: 'Candles lit',
    })

    expectOk(await admin.post(`/api/v1/services/${service.id}/close`))
    const res = await admin.put(`/api/v1/services/${service.id}/steps`, {
      steps: [],
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('need help', () => {
  it('reaches the top of Attention, and the volunteer sees who is coming', async () => {
    const notices: Notice[] = []
    h.ctx.notifyHook = async (n) => {
      notices.push(n)
    }
    const c = await linkClient(pp.id)
    const cur = await current(c, pp.id)
    expect(cur.help).toBeNull()

    const help = expectOk(
      await c.post('/api/v1/runner/help', {
        runId: cur.run.id,
        itemId: pp.itemIds[0],
        message: 'The projector won’t turn on',
      }),
    )
    expect(help).toMatchObject({
      status: 'open',
      roleName: 'ProPresenter',
      itemTitle: 'Power on Mac',
    })
    expect(notices).toEqual([
      expect.objectContaining({
        kind: 'help',
        title: 'ProPresenter needs help',
        body: 'With “Power on Mac” · The projector won’t turn on',
      }),
    ])

    // Asking again updates the same request.
    const again = expectOk(
      await c.post('/api/v1/runner/help', { runId: cur.run.id }),
    )
    expect(again.id).toBe(help.id)
    expect(notices).toHaveLength(1)

    const dash = expectOk(await admin.get('/api/v1/dashboard/live'))
    expect(dash.attention[0]).toMatchObject({
      kind: 'help',
      helpId: help.id,
      title: 'ProPresenter needs help',
      acknowledged: false,
    })
    expect(
      dash.roles.find((r: { name: string }) => r.name === 'ProPresenter'),
    ).toMatchObject({ status: 'attention', note: 'Asked for help' })

    expectOk(await admin.post(`/api/v1/help/${help.id}/acknowledge`))
    expect((await current(c, pp.id)).help).toMatchObject({
      status: 'acknowledged',
      acknowledgedBy: 'Alex Rivera',
    })

    expectOk(await admin.post(`/api/v1/help/${help.id}/resolve`))
    expect((await current(c, pp.id)).help).toBeNull()
    const list = expectOk(await admin.get('/api/v1/help'))
    expect(list).toEqual([])
  })

  it('only for the credential’s own roles, and the volunteer can cancel', async () => {
    const c = await linkClient(pp.id)
    const other = await linkClient(sound.id)
    const cur = await current(c, pp.id)
    const res = await other.post('/api/v1/runner/help', { runId: cur.run.id })
    expect(res.statusCode).toBe(403)

    const help = expectOk(
      await c.post('/api/v1/runner/help', { runId: cur.run.id }),
    )
    expect(help.itemTitle).toBeNull()
    expect(
      (await other.post(`/api/v1/runner/help/${help.id}/cancel`)).statusCode,
    ).toBe(403)
    expectOk(await c.post(`/api/v1/runner/help/${help.id}/cancel`))
    expect((await current(c, pp.id)).help).toBeNull()
  })
})

describe('web push', () => {
  function installPush(fail?: number) {
    const sent: { endpoint: string; payload: Record<string, string> }[] = []
    const sender: Sender = async (sub, payload, opts) => {
      expect(opts.vapidDetails.subject).toBe('https://runbook.example.org')
      if (fail) throw Object.assign(new Error('gone'), { statusCode: fail })
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) })
      return { statusCode: 201, body: '', headers: {} }
    }
    const push = new Push(h.ctx, generateVAPIDKeys(), sender).install()
    return { push, sent }
  }
  const subscribe = (endpoint: string, prefs: Record<string, boolean>) =>
    admin.post('/api/v1/push/subscriptions', {
      subscription: { endpoint, keys: { p256dh: 'BPk', auth: 'auth' } },
      prefs,
      label: 'Phone',
    })

  it('tells subscribed devices, by their choices', async () => {
    const { push, sent } = installPush()
    const cfg = expectOk(await admin.get('/api/v1/push/config'))
    expect(cfg.publicKey).toBe(push.keys.publicKey)

    expectOk(
      await subscribe('https://push.example/a', {
        help: true,
        report: false,
        behind: true,
      }),
    )
    expectOk(
      await subscribe('https://push.example/b', {
        help: false,
        report: true,
        behind: false,
      }),
    )
    const lookup = expectOk(
      await admin.post('/api/v1/push/subscriptions/lookup', {
        endpoint: 'https://push.example/a',
      }),
    )
    expect(lookup.device).toMatchObject({
      label: 'Phone',
      prefs: { help: true },
    })
    expect(
      (
        await admin.post('/api/v1/push/subscriptions', {
          subscription: {
            endpoint: 'http://push.example/insecure',
            keys: { p256dh: 'x', auth: 'y' },
          },
          prefs: { help: true, report: true, behind: true },
        })
      ).statusCode,
    ).toBe(400)

    const c = await linkClient(pp.id)
    const cur = await current(c, pp.id)
    expectOk(await c.post('/api/v1/runner/help', { runId: cur.run.id }))
    await new Promise((r) => setTimeout(r, 20))
    expect(sent).toEqual([
      {
        endpoint: 'https://push.example/a',
        payload: expect.objectContaining({
          title: 'ProPresenter needs help',
          url: '/admin',
        }),
      },
    ])

    // Falling behind is sent once per role per service.
    sent.length = 0
    h.clock.set('2026-12-14T13:40:00Z') // 8:40: Sound's setup was due 8:30
    await push.checkBehind()
    await push.checkBehind()
    expect(sent.map((s) => s.payload.title)).toEqual([
      'ProPresenter is behind',
      'Sound is behind',
    ])

    const test = expectOk(
      await admin.post('/api/v1/push/test', {
        endpoint: 'https://push.example/b',
      }),
    )
    expect(test.delivered).toBe(true)
    expectOk(
      await admin.post('/api/v1/push/subscriptions/remove', {
        endpoint: 'https://push.example/b',
      }),
    )
    expect(
      (
        await admin.post('/api/v1/push/subscriptions/lookup', {
          endpoint: 'https://push.example/b',
        })
      ).json().device,
    ).toBeNull()
  })

  it('forgets devices the browser dropped', async () => {
    installPush(410)
    expectOk(
      await subscribe('https://push.example/gone', {
        help: true,
        report: true,
        behind: true,
      }),
    )
    const res = expectOk(
      await admin.post('/api/v1/push/test', {
        endpoint: 'https://push.example/gone',
      }),
    )
    expect(res.delivered).toBe(false)
    expect(await h.ctx.c.pushSubscriptions.countDocuments()).toBe(0)
  })
})

describe('trends', () => {
  it('summarises recent closed services, per role and per step', async () => {
    const past = []
    for (const day of ['2026-11-30', '2026-12-07']) {
      past.push(
        expectOk(
          await admin.post('/api/v1/services', {
            name: 'Sunday 9:00 AM',
            startLocal: `${day}T09:00`,
            endLocal: `${day}T10:15`,
          }),
        ),
      )
    }
    // Nov 30: ProPresenter skipped "Save playlist". Dec 7: everything done,
    // Setup finished 30 min before start (8:30 local = 13:30 UTC).
    const runs = await h.ctx.c.runs.find({}).toArray()
    const roleRun = (serviceId: string, roleId: string) =>
      runs.find(
        (r) =>
          r.serviceId.toHexString() === serviceId &&
          r.roleId.toHexString() === roleId,
      )!
    const check = async (
      serviceId: string,
      roleId: string,
      itemIds: string[],
      at: string,
    ) => {
      const set: Record<string, unknown> = {}
      for (const id of itemIds)
        set[`items.${id}`] = {
          done: true,
          doneAt: new Date(at),
          note: null,
          updatedAt: new Date(at),
          deviceId: null,
        }
      await h.ctx.c.runs.updateOne(
        { _id: roleRun(serviceId, roleId)._id },
        { $set: set },
      )
    }
    await check(
      past[0].id,
      pp.id,
      pp.itemIds.slice(0, 2),
      '2026-11-30T13:50:00Z',
    )
    await check(past[0].id, sound.id, sound.itemIds, '2026-11-30T13:40:00Z')
    await check(past[1].id, pp.id, pp.itemIds, '2026-12-07T13:30:00Z')
    await check(past[1].id, sound.id, sound.itemIds, '2026-12-07T13:20:00Z')

    const t = expectOk(await admin.get('/api/v1/dashboard/trends?weeks=4'))
    expect(t.services.map((s: { startLocal: string }) => s.startLocal)).toEqual(
      ['2026-11-30T09:00', '2026-12-07T09:00'],
    )
    expect(t.services.map((s: { pct: number }) => s.pct)).toEqual([75, 100])
    expect(
      t.services.map(
        (s: { setupFinishedBeforeStartMin: number }) =>
          s.setupFinishedBeforeStartMin,
      ),
    ).toEqual([10, 30])
    expect(t.summary).toMatchObject({ services: 2, avgPct: 88 })
    const ppTrend = t.roles.find(
      (r: { name: string }) => r.name === 'ProPresenter',
    )
    expect(ppTrend.points.map((p: { pct: number }) => p.pct)).toEqual([67, 100])
    expect(t.skipped).toEqual([
      expect.objectContaining({ title: 'Save playlist', skipped: 1, of: 2 }),
    ])
    // The live service today isn't part of it.
    expect(t.services).toHaveLength(2)
  })
})
