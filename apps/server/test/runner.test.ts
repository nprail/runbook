import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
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

beforeEach(async () => {
  h = await makeHarness() // 8:00 AM local, Mon Dec 14 2026
  admin = await setupAdmin(h)
  pp = await createRole(admin, 'ProPresenter', [
    ['setup', 'Power on Mac', true, -45],
    ['setup', 'Open playlist', true, -40],
    ['service', 'Run slides', true, null],
    ['shutdown', 'Save playlist', true, 15],
  ])
  sound = await createRole(admin, 'Sound', [
    ['setup', 'Check mic batteries', true, -30],
  ])
  expectOk(
    await admin.post('/api/v1/services', {
      name: 'Sunday 9:00 AM',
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
  return { c, link }
}

async function makePhoto(): Promise<Buffer> {
  return sharp({
    create: { width: 3000, height: 2000, channels: 3, background: '#336699' },
  })
    .jpeg()
    .withExifMerge({ IFD0: { Make: 'TestCam', Artist: 'Volunteer' } })
    .toBuffer()
}

function multipart(
  fields: Record<string, string>,
  file?: { name: string; type: string; data: Buffer },
) {
  const boundary = '----runbooktest'
  const chunks: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
      ),
    )
  }
  if (file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`,
      ),
    )
    chunks.push(file.data, Buffer.from('\r\n'))
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`))
  return {
    payload: Buffer.concat(chunks),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  }
}

describe('runner via role link', () => {
  it('shows the current service run with deadlines computed on the local wall clock', async () => {
    const { c } = await linkClient(pp.id)
    const station = expectOk(await c.get('/api/v1/runner/stations/me'))
    expect(station).toMatchObject({
      kind: 'link',
      name: 'ProPresenter',
      lastRoleId: pp.id,
    })
    expect(station.roles).toHaveLength(1)

    const cur = expectOk(await c.get(`/api/v1/runner/current?roleId=${pp.id}`))
    expect(cur.nowLocal).toBe('2026-12-14T08:00')
    expect(cur.service).toMatchObject({
      name: 'Sunday 9:00 AM',
      startLocal: '2026-12-14T09:00',
      minutesUntilStart: 60,
      status: 'live',
    })
    expect(
      cur.items.map((i: { dueLocal: string | null }) => i.dueLocal),
    ).toEqual([
      '2026-12-14T08:15',
      '2026-12-14T08:20',
      null,
      '2026-12-14T10:30',
    ])
    expect(cur.items[0]).toMatchObject({
      minutesUntilDue: 15,
      dueState: 'upcoming',
    })
    expect(cur.readOnly).toBe(false)
    expect(cur.run.progress).toEqual({ done: 0, total: 4, pct: 0 })
  })

  it('cannot see or touch another role', async () => {
    const { c } = await linkClient(pp.id)
    expect(
      (await c.get(`/api/v1/runner/current?roleId=${sound.id}`)).statusCode,
    ).toBe(403)
    const soundCur = expectOk(
      await admin.get(`/api/v1/runner/current?roleId=${sound.id}`),
    )
    const put = await c.put(
      `/api/v1/runner/runs/${soundCur.run.id}/items/${sound.itemIds[0]}`,
      { done: true },
    )
    expect(put.statusCode).toBe(403)
    // Admin-only routes stay closed to link holders.
    expect((await c.get('/api/v1/reports')).statusCode).toBe(401)
  })

  it('checks items idempotently, converges under concurrent writes and tracks completion', async () => {
    const { c } = await linkClient(pp.id)
    const other = new Client(h.app)
    other.headers['x-role-link'] = c.headers['x-role-link']!
    const cur = expectOk(await c.get(`/api/v1/runner/current?roleId=${pp.id}`))
    const url = (i: number) =>
      `/api/v1/runner/runs/${cur.run.id}/items/${pp.itemIds[i]}`

    const first = expectOk(
      await c.put(url(0), { done: true, note: 'HDMI reseated' }),
    )
    const doneAt = first.run.items[pp.itemIds[0]!].doneAt
    h.clock.advance(2)
    const again = expectOk(await c.put(url(0), { done: true }))
    expect(again.run.items[pp.itemIds[0]!]).toMatchObject({
      done: true,
      doneAt,
      note: 'HDMI reseated',
    })

    // Two devices racing on the same item converge to a single state.
    await Promise.all([
      c.put(url(1), { done: true }),
      other.put(url(1), { done: false }),
      c.put(url(1), { done: true }),
    ])
    const after = expectOk(
      await c.get(`/api/v1/runner/current?roleId=${pp.id}`),
    )
    expect(typeof after.run.items[pp.itemIds[1]!].done).toBe('boolean')

    for (const i of [1, 2, 3]) expectOk(await c.put(url(i), { done: true }))
    const done = expectOk(await c.get(`/api/v1/runner/current?roleId=${pp.id}`))
    expect(done.run.progress).toEqual({ done: 4, total: 4, pct: 100 })
    expect(done.run.completedAt).not.toBeNull()
    expect(done.run.phaseStatus).toEqual({
      setup: 'done',
      service: 'done',
      shutdown: 'done',
    })
    expectOk(await c.put(url(3), { done: false }))
    expect(
      expectOk(await c.get(`/api/v1/runner/current?roleId=${pp.id}`)).run
        .completedAt,
    ).toBeNull()
  })

  it('rejects unknown items and revoked or rotated links', async () => {
    const { c, link } = await linkClient(pp.id)
    const cur = expectOk(await c.get(`/api/v1/runner/current?roleId=${pp.id}`))
    expect(
      (
        await c.put(`/api/v1/runner/runs/${cur.run.id}/items/i_nothere`, {
          done: true,
        })
      ).statusCode,
    ).toBe(404)
    const rotated = expectOk(
      await admin.post('/api/v1/role-links', { roleId: pp.id }),
    )
    expect(rotated.slug).not.toBe(link.slug)
    expect(rotated.slug.length).toBeGreaterThanOrEqual(22)
    expect((await c.get('/api/v1/runner/stations/me')).statusCode).toBe(401)
    expect(expectOk(await admin.get('/api/v1/role-links'))).toHaveLength(1)
  })

  it('accepts a photo report, strips EXIF and resizes it, and resolves it into a Tip', async () => {
    const { c } = await linkClient(pp.id)
    const cur = expectOk(await c.get(`/api/v1/runner/current?roleId=${pp.id}`))
    const photo = await makePhoto()
    expect((await sharp(photo).metadata()).exif).toBeDefined()
    const mp = multipart(
      {
        runId: cur.run.id,
        itemId: pp.itemIds[1]!,
        text: 'Playlist folder is missing',
      },
      { name: 'IMG_1.jpg', type: 'image/jpeg', data: photo },
    )
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/v1/runner/reports',
      payload: mp.payload,
      headers: { ...mp.headers, 'x-role-link': c.headers['x-role-link']! },
    })
    const report = expectOk(res)
    expect(report).toMatchObject({
      status: 'open',
      itemTitle: 'Open playlist',
      roleName: 'ProPresenter',
    })
    expect(report.photoFileIds).toHaveLength(1)

    const file = await admin.get(`/api/v1/files/${report.photoFileIds[0]}`)
    expect(file.statusCode).toBe(200)
    const meta = await sharp(file.rawPayload).metadata()
    expect(meta.exif).toBeUndefined()
    expect(Math.max(meta.width!, meta.height!)).toBe(2000)
    // The link's upload quota is charged.
    const link = await h.ctx.c.roleLinks.findOne({
      revokedAt: null,
      roleId: (await h.ctx.c.roles.findOne({ name: 'ProPresenter' }))!._id,
    })
    expect(link!.uploadBytesUsed).toBe(file.rawPayload.length)
    // Report photos are admin-only.
    expect(
      (await c.get(`/api/v1/runner/files/${report.photoFileIds[0]}`))
        .statusCode,
    ).toBe(404)

    const inbox = expectOk(await admin.get('/api/v1/reports'))
    expect(inbox.counts).toEqual({ active: 1, resolved: 0 })
    expectOk(
      await admin.patch(`/api/v1/reports/${report.id}`, {
        status: 'acknowledged',
      }),
    )
    const resolved = expectOk(
      await admin.post(`/api/v1/reports/${report.id}/resolve`, {
        resolution: 'Renamed folder',
        saveAsTip: true,
        tipText: 'The playlist folder is now named by year.',
      }),
    )
    expect(resolved.status).toBe('resolved')
    expect(resolved.tipId).not.toBeNull()

    const after = expectOk(
      await c.get(`/api/v1/runner/current?roleId=${pp.id}`),
    )
    expect(after.items[1].tips[0].text).toBe(
      'The playlist folder is now named by year.',
    )
  })

  it('requires text or a photo on reports', async () => {
    const { c } = await linkClient(pp.id)
    const cur = expectOk(await c.get(`/api/v1/runner/current?roleId=${pp.id}`))
    const mp = multipart({ runId: cur.run.id, itemId: pp.itemIds[0]! })
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/v1/runner/reports',
      payload: mp.payload,
      headers: { ...mp.headers, 'x-role-link': c.headers['x-role-link']! },
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('stations (paired devices)', () => {
  it('pairs with a one-time code, scopes to its roles and can be revoked', async () => {
    const code = expectOk(
      await admin.post('/api/v1/devices/pairing-codes', {
        roleIds: [pp.id, sound.id],
        name: 'Media desk iPad',
      }),
    )
    expect(code.code).toMatch(/^[A-Z2-9]{8}$/)
    const anon = new Client(h.app)
    const pretty = `${code.code.slice(0, 4)} ${code.code.slice(4).toLowerCase()}`
    const paired = expectOk(
      await anon.post('/api/v1/devices/pair', { code: pretty }),
    )
    expect(paired.token).toMatch(/^rbd_/)
    expect(
      (await anon.post('/api/v1/devices/pair', { code: code.code })).statusCode,
    ).toBe(400) // one-time

    const dev = new Client(h.app)
    dev.headers.authorization = `Bearer ${paired.token}`
    const station = expectOk(await dev.get('/api/v1/runner/stations/me'))
    expect(station).toMatchObject({
      kind: 'device',
      name: 'Media desk iPad',
      lastRoleId: null,
    })
    expect(station.roles.map((r: { name: string }) => r.name)).toEqual([
      'ProPresenter',
      'Sound',
    ])
    expectOk(
      await dev.put('/api/v1/runner/stations/me/last-role', {
        roleId: sound.id,
      }),
    )
    expect(
      expectOk(await dev.get('/api/v1/runner/stations/me')).lastRoleId,
    ).toBe(sound.id)

    const devices = expectOk(await admin.get('/api/v1/devices'))
    expect(devices[0]).toMatchObject({
      name: 'Media desk iPad',
      online: true,
      lastRoleId: sound.id,
    })
    expect(JSON.stringify(devices)).not.toContain('token')

    // Only its roles.
    const lighting = expectOk(
      await admin.post('/api/v1/roles', { name: 'Lighting' }),
    )
    expect(
      (await dev.get(`/api/v1/runner/current?roleId=${lighting.id}`))
        .statusCode,
    ).toBe(403)

    expectOk(await admin.post(`/api/v1/devices/${paired.device.id}/revoke`))
    expect((await dev.get('/api/v1/runner/stations/me')).statusCode).toBe(401)
  })

  it('rejects expired pairing codes', async () => {
    const code = expectOk(
      await admin.post('/api/v1/devices/pairing-codes', { roleIds: [pp.id] }),
    )
    h.clock.advance(11)
    expect(
      (
        await new Client(h.app).post('/api/v1/devices/pair', {
          code: code.code,
        })
      ).statusCode,
    ).toBe(400)
  })
})

describe('run lifecycle', () => {
  it('closes services to read-only and reopens them for the reopen window', async () => {
    const { c } = await linkClient(pp.id)
    const cur = expectOk(await c.get(`/api/v1/runner/current?roleId=${pp.id}`))
    expectOk(await admin.post(`/api/v1/services/${cur.service.id}/close`))
    const closed = expectOk(await admin.get('/api/v1/services'))
    expect(closed.services[0].status).toBe('closed')
    // Runner no longer shows the closed service, and writes are refused.
    expect(
      expectOk(await c.get(`/api/v1/runner/current?roleId=${pp.id}`)).service,
    ).toBeNull()
    expect(
      (
        await c.put(
          `/api/v1/runner/runs/${cur.run.id}/items/${pp.itemIds[0]}`,
          { done: true },
        )
      ).statusCode,
    ).toBe(403)

    const reopened = expectOk(
      await admin.post(`/api/v1/services/${cur.service.id}/reopen`),
    )
    expect(reopened.status).toBe('live')
    expect(reopened.reopenUntil).toBe('2026-12-14T19:00:00.000Z')
    expectOk(
      await c.put(`/api/v1/runner/runs/${cur.run.id}/items/${pp.itemIds[0]}`, {
        done: true,
      }),
    )
    expect(
      await h.ctx.c.auditLog.countDocuments({ action: 'service.reopen' }),
    ).toBe(1)

    // After the window the scheduler closes it again.
    h.clock.advance(6 * 60 + 1)
    const { tick } = await import('../src/lib/lifecycle.ts')
    await tick(h.ctx)
    expect(
      expectOk(await admin.get('/api/v1/services')).services[0].status,
    ).toBe('closed')
  })

  it('reopens a single run while the rest of the service stays closed', async () => {
    const ppRun = expectOk(
      await admin.get(`/api/v1/runner/current?roleId=${pp.id}`),
    ).run
    const soundRun = expectOk(
      await admin.get(`/api/v1/runner/current?roleId=${sound.id}`),
    ).run
    expectOk(await admin.post(`/api/v1/services/${ppRun.serviceId}/close`))
    expectOk(await admin.post(`/api/v1/runs/${ppRun.id}/reopen`))
    const { c } = await linkClient(pp.id)
    expectOk(
      await c.put(`/api/v1/runner/runs/${ppRun.id}/items/${pp.itemIds[0]}`, {
        done: true,
      }),
    )
    const { c: s } = await linkClient(sound.id)
    expect(
      (
        await s.put(
          `/api/v1/runner/runs/${soundRun.id}/items/${sound.itemIds[0]}`,
          { done: true },
        )
      ).statusCode,
    ).toBe(403)
  })

  it('auto-closes N minutes after the end', async () => {
    const { tick } = await import('../src/lib/lifecycle.ts')
    h.clock.set('2026-12-14T18:14:00Z') // 13:14 local: end 10:15 + 180 min = 13:15
    await tick(h.ctx)
    expect(
      expectOk(await admin.get('/api/v1/services')).services[0].status,
    ).toBe('live')
    h.clock.advance(1)
    await tick(h.ctx)
    expect(
      expectOk(await admin.get('/api/v1/services')).services[0].status,
    ).toBe('closed')
    expect(await h.ctx.c.runs.countDocuments({ closedAt: null })).toBe(0)
  })

  it('publishing a new template moves only runs that have not started', async () => {
    const { c } = await linkClient(pp.id)
    const cur = expectOk(await c.get(`/api/v1/runner/current?roleId=${pp.id}`))
    expectOk(
      await c.put(`/api/v1/runner/runs/${cur.run.id}/items/${pp.itemIds[0]}`, {
        done: true,
      }),
    )
    const soundBefore = expectOk(
      await admin.get(`/api/v1/runner/current?roleId=${sound.id}`),
    ).run
    for (const r of [pp, sound]) {
      expectOk(
        await admin.put(`/api/v1/roles/${r.id}/template`, {
          items: [{ phase: 'setup', title: 'New item', required: true }],
        }),
      )
      expectOk(await admin.post(`/api/v1/roles/${r.id}/template/publish`))
    }
    expect(
      expectOk(await c.get(`/api/v1/runner/current?roleId=${pp.id}`)).run
        .templateVersion,
    ).toBe(1)
    const soundAfter = expectOk(
      await admin.get(`/api/v1/runner/current?roleId=${sound.id}`),
    ).run
    expect(soundAfter.id).toBe(soundBefore.id)
    expect(soundAfter.templateVersion).toBe(2)
  })

  it('creates runs lazily for roles added after the service', async () => {
    const late = await createRole(admin, 'Stream', [
      ['setup', 'Start encoder', true, -10],
    ])
    const cur = expectOk(
      await admin.get(`/api/v1/runner/current?roleId=${late.id}`),
    )
    expect(cur.run).not.toBeNull()
    expect(cur.items).toHaveLength(1)
  })
})
