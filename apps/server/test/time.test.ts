import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '@runbook/contract'
import {
  computeStatus,
  expandRule,
  pickCurrentService,
} from '../src/lib/lifecycle.ts'
import { tick } from '../src/lib/lifecycle.ts'
import type { ServiceDoc } from '../src/db.ts'
import { ObjectId } from 'mongodb'
import {
  Client,
  createRole,
  expectOk,
  makeHarness,
  setupAdmin,
  type Harness,
} from './helpers.ts'

const settings: Settings = {
  churchName: 'x',
  timezone: 'America/Indiana/Indianapolis',
  publicUrl: 'https://x',
  ...DEFAULT_SETTINGS,
}
const svc = (
  startLocal: string,
  endLocal: string | null = null,
  extra: Partial<ServiceDoc> = {},
): ServiceDoc => ({
  _id: new ObjectId(),
  campusId: new ObjectId(),
  createdAt: new Date(),
  updatedAt: new Date(),
  name: startLocal,
  startLocal,
  endLocal,
  scheduleRuleId: null,
  status: 'upcoming',
  closedAt: null,
  reopenUntil: null,
  ...extra,
})

describe('service selection and status on floating times', () => {
  const now = new Date('2026-12-13T15:30:00Z')
  const s9 = svc('2026-12-13T09:00', '2026-12-13T10:15')
  const s11 = svc('2026-12-13T11:00', '2026-12-13T12:15')

  it('prefers the service in progress, then the next, then a recent one', () => {
    expect(
      pickCurrentService([s9, s11], '2026-12-13T09:30', now, settings),
    ).toBe(s9)
    expect(
      pickCurrentService([s9, s11], '2026-12-13T10:30', now, settings),
    ).toBe(s11)
    expect(
      pickCurrentService([s9, s11], '2026-12-13T12:30', now, settings),
    ).toBe(s11)
    expect(
      pickCurrentService([s9, s11], '2026-12-12T21:30', now, settings),
    ).toBe(s9) // inside the 12 h window before start
    expect(
      pickCurrentService([s9, s11], '2026-12-12T20:00', now, settings),
    ).toBeNull() // 13 h before: outside it
    expect(
      pickCurrentService([s9, s11], '2026-12-13T18:30', now, settings),
    ).toBeNull() // more than 6 h after the last end
  })

  it('uses the default service length when there is no end', () => {
    const open = svc('2026-12-13T09:00')
    expect(computeStatus(open, '2026-12-13T13:14', now, settings)).toBe('live') // 9:00 + 75 + 180 = 13:15
    expect(computeStatus(open, '2026-12-13T13:15', now, settings)).toBe(
      'closed',
    )
    expect(computeStatus(open, '2026-12-12T20:59', now, settings)).toBe(
      'upcoming',
    )
  })

  it('expands weekly rules into the same wall-clock time across DST changes', () => {
    const spring = expandRule(
      { weekday: 0, startTime: '09:00', daysAhead: 21 },
      '2026-03-01T00:00',
    )
    expect(spring).toEqual([
      '2026-03-01T09:00',
      '2026-03-08T09:00',
      '2026-03-15T09:00',
      '2026-03-22T09:00',
    ])
    const fall = expandRule(
      { weekday: 0, startTime: '09:00', daysAhead: 14 },
      '2026-10-25T10:00',
    )
    expect(fall).toEqual(['2026-11-01T09:00', '2026-11-08T09:00'])
  })
})

describe('time handling end to end', () => {
  let h: Harness
  let admin: Client
  beforeEach(async () => {
    h = await makeHarness('2026-03-07T15:00:00Z') // Sat Mar 7 2026, 10:00 EST, the day before spring forward
    admin = await setupAdmin(h)
  })
  afterEach(async () => h.close())

  it('creates recurring services that stay at 9:00 across the DST change', async () => {
    expectOk(
      await admin.post('/api/v1/schedule-rules', {
        name: 'Sunday 9:00 AM',
        weekday: 0,
        startTime: '09:00',
        durationMin: 75,
        daysAhead: 14,
      }),
    )
    await tick(h.ctx)
    await tick(h.ctx) // idempotent
    const list = expectOk(await admin.get('/api/v1/services'))
    expect(
      list.services.map((s: { startLocal: string }) => s.startLocal),
    ).toEqual(['2026-03-08T09:00', '2026-03-15T09:00'])
    expect(list.services[0].endLocal).toBe('2026-03-08T10:15')

    // On Sunday after the change (EDT, UTC-4) 12:55Z is 8:55 local.
    h.clock.set('2026-03-08T12:55:00Z')
    expect(expectOk(await admin.get('/api/v1/dashboard/live'))).toMatchObject({
      nowLocal: '2026-03-08T08:55',
      service: { minutesUntilStart: 5 },
    })
  })

  it('never alters stored services when the timezone changes', async () => {
    const s = expectOk(
      await admin.post('/api/v1/services', {
        name: 'Special',
        startLocal: '2026-03-08T18:30',
      }),
    )
    expectOk(
      await admin.patch('/api/v1/settings', {
        timezone: 'America/Los_Angeles',
      }),
    )
    const after = expectOk(await admin.get('/api/v1/services')).services.find(
      (x: { id: string }) => x.id === s.id,
    )
    expect(after.startLocal).toBe('2026-03-08T18:30')
    expect(expectOk(await admin.get('/api/v1/dashboard/live')).nowLocal).toBe(
      '2026-03-07T07:00',
    )
  })

  it('rejects service times that carry an offset', async () => {
    expect(
      (
        await admin.post('/api/v1/services', {
          name: 'Bad',
          startLocal: '2026-03-08T09:00Z',
        })
      ).statusCode,
    ).toBe(400)
    expect(
      (
        await admin.post('/api/v1/services', {
          name: 'Bad',
          startLocal: '2026-03-08T09:00:00-05:00',
        })
      ).statusCode,
    ).toBe(400)
    expect(
      (
        await admin.post('/api/v1/services', {
          name: 'Bad',
          startLocal: '2026-03-08T10:00',
          endLocal: '2026-03-08T09:00',
        })
      ).statusCode,
    ).toBe(400)
  })

  it('keeps service times offset-free in payloads and exports', async () => {
    const role = await createRole(admin, 'Sound', [
      ['setup', 'Check mics', true, -30],
    ])
    expectOk(
      await admin.post('/api/v1/services', {
        name: 'Sunday 9:00 AM',
        startLocal: '2026-03-08T09:00',
        endLocal: '2026-03-08T10:15',
      }),
    )
    h.clock.set('2026-03-08T12:00:00Z') // 8:00 EDT
    const cur = expectOk(
      await admin.get(`/api/v1/runner/current?roleId=${role.id}`),
    )
    const localish = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
    for (const v of [
      cur.nowLocal,
      cur.service.startLocal,
      cur.service.endLocal,
      cur.service.effectiveEndLocal,
      cur.items[0].dueLocal,
    ]) {
      expect(v).toMatch(localish)
    }
    const json = JSON.parse(
      (await admin.get('/api/v1/export?format=json')).body,
    )
    for (const s of json.services) {
      expect(s.startLocal).toMatch(localish)
      expect(s.endLocal ?? '2026-01-01T00:00').toMatch(localish)
    }
    expect(JSON.stringify(json)).not.toMatch(/passwordHash|tokenHash/)
    const csv = (await admin.get('/api/v1/export?format=csv&dataset=services'))
      .body
    expect(csv).toContain('2026-03-08T09:00')
    expect(csv).not.toMatch(/2026-03-08T09:00(:00)?(Z|[+-]\d{2})/)
  })
})
