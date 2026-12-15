import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  Client,
  createRole,
  expectOk,
  makeHarness,
  setupAdmin,
  type Harness,
} from './helpers.ts'
import { tick } from '../src/lib/lifecycle.ts'

let h: Harness
let admin: Client

beforeEach(async () => {
  h = await makeHarness('2026-12-13T13:45:00Z') // Sunday Dec 13, 8:45 AM local
  admin = await setupAdmin(h)
})
afterEach(async () => {
  await h.close()
})

async function link(roleId: string) {
  const l = expectOk(await admin.post('/api/v1/role-links', { roleId }))
  const c = new Client(h.app)
  c.headers['x-role-link'] = l.slug
  return c
}

describe('dashboard', () => {
  it('computes role status, overdue and no-activity Attention, and stats', async () => {
    const cam = await createRole(admin, 'Camera 1', [
      ['setup', 'Focus and white balance check', true, -30],
      ['setup', 'Optional framing', false, -30],
    ])
    const lights = await createRole(admin, 'Lighting', [
      ['setup', 'Recall Sunday scene', true, null],
    ])
    const lobby = await createRole(admin, 'Lobby screens', [
      ['setup', 'Power on screens', true, -15],
    ])
    expectOk(
      await admin.post('/api/v1/services', {
        name: 'Sunday 9:00 AM',
        startLocal: '2026-12-13T09:00',
        endLocal: '2026-12-13T10:15',
      }),
    )

    const camC = await link(cam.id)
    const camRun = expectOk(
      await camC.get(`/api/v1/runner/current?roleId=${cam.id}`),
    ).run
    expectOk(
      await camC.put(
        `/api/v1/runner/runs/${camRun.id}/items/${cam.itemIds[1]}`,
        { done: true },
      ),
    )
    const lobbyC = await link(lobby.id)
    const lobbyRun = expectOk(
      await lobbyC.get(`/api/v1/runner/current?roleId=${lobby.id}`),
    ).run
    expectOk(
      await lobbyC.put(
        `/api/v1/runner/runs/${lobbyRun.id}/items/${lobby.itemIds[0]}`,
        { done: true },
      ),
    )

    const d = expectOk(await admin.get('/api/v1/dashboard/live'))
    expect(d.nowLocal).toBe('2026-12-13T08:45')
    expect(d.service).toMatchObject({
      name: 'Sunday 9:00 AM',
      minutesUntilStart: 15,
    })
    const byName = Object.fromEntries(
      d.roles.map((r: { name: string }) => [r.name, r]),
    )
    expect(byName['Camera 1']).toMatchObject({
      status: 'attention',
      pct: 50,
      overdueRequired: 1,
      note: '1 required item overdue',
    })
    expect(byName['Lobby screens']).toMatchObject({
      status: 'done',
      pct: 100,
      phaseLabel: 'All phases',
    })
    expect(byName['Lobby screens'].note).toBe('Finished 8:45 AM')
    // Lighting has no Setup deadline: warns from 30 min before start.
    expect(byName['Lighting']).toMatchObject({
      status: 'attention',
      note: 'No activity yet',
      phaseLabel: 'Not started',
    })
    expect(d.stats).toMatchObject({
      roleCount: 3,
      rolesDone: 1,
      overdueRequired: 1,
      overallPct: 50,
    })

    const kinds = d.attention.map(
      (a: { kind: string; title: string }) => `${a.kind}:${a.title}`,
    )
    expect(kinds).toContain('overdue:Camera 1 is behind')
    expect(kinds).toContain('no_activity:Lighting has not started')
    expect(
      d.attention.find((a: { kind: string }) => a.kind === 'overdue').detail,
    ).toBe('Focus and white balance check is 15 min overdue')
    void lights
  })

  it('builds a Recap of the previous service day', async () => {
    const pp = await createRole(admin, 'ProPresenter', [
      ['setup', 'Power on Mac', true, -45],
      ['setup', 'Open playlist', true, -40],
      ['shutdown', 'Back up encoder', false, 15],
    ])
    expectOk(
      await admin.post('/api/v1/services', {
        name: 'Sunday 9:00 AM',
        startLocal: '2026-12-13T09:00',
        endLocal: '2026-12-13T10:15',
      }),
    )
    expectOk(
      await admin.post('/api/v1/services', {
        name: 'Sunday 11:00 AM',
        startLocal: '2026-12-13T11:00',
        endLocal: '2026-12-13T12:15',
      }),
    )
    const c = await link(pp.id)
    const run = expectOk(
      await c.get(`/api/v1/runner/current?roleId=${pp.id}`),
    ).run
    h.clock.set('2026-12-13T13:32:00Z') // 8:32 local: setup finishes 28 min before start
    for (const i of [0, 1])
      expectOk(
        await c.put(`/api/v1/runner/runs/${run.id}/items/${pp.itemIds[i]}`, {
          done: true,
        }),
      )

    // Next Sunday morning: the previous day is closed.
    h.clock.set('2026-12-20T13:00:00Z')
    await tick(h.ctx)
    const recap = expectOk(await admin.get('/api/v1/dashboard/review'))
    expect(recap.service.startLocal).toBe('2026-12-13T11:00')
    expect(recap.sameDayServices).toBe(2)
    expect(recap.setupFinishedBeforeStartMin).toBe(28)
    expect(recap.mostSkipped[0]).toMatchObject({
      title: 'Back up encoder',
      count: 2,
    })
    // 2 of 3 items on the 9:00 run, 0 of 3 at 11:00.
    expect(recap.averagePct).toBe(33)
    // Each role's run is listed so a single run can be reopened from the Recap.
    expect(recap.runs).toHaveLength(2)
    expect(recap.runs[0]).toMatchObject({
      serviceStartLocal: '2026-12-13T09:00',
      pct: 67,
    })
    expect(recap.roles[0].phaseFinishedMinutes.setup).toBe(28)
  })

  it('shows no service when nothing is scheduled', async () => {
    const d = expectOk(await admin.get('/api/v1/dashboard/live'))
    expect(d.service).toBeNull()
    expect(d.roles).toEqual([])
  })
})
