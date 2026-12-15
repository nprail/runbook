import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ADMIN,
  Client,
  expectOk,
  makeHarness,
  setupAdmin,
  type Harness,
} from './helpers.ts'

let h: Harness
beforeEach(async () => {
  h = await makeHarness()
})
afterEach(async () => {
  await h.close()
})

describe('setup and auth', () => {
  it('reports setup required, then runs the wizard exactly once', async () => {
    const anon = new Client(h.app)
    expect(expectOk(await anon.get('/api/v1/server-info'))).toMatchObject({
      setupRequired: true,
      product: 'runbook',
      apiVersion: 1,
    })
    const admin = await setupAdmin(h)
    const info = expectOk(await anon.get('/api/v1/server-info'))
    expect(info).toMatchObject({
      setupRequired: false,
      name: 'Riverside Church',
      brandColor: expect.stringMatching(/^#[0-9a-f]{6}$/i),
    })
    const again = await anon.post('/api/v1/setup', {
      churchName: 'X',
      timezone: 'UTC',
      publicUrl: 'https://x.example',
      admin: { name: 'X', email: 'x@example.org', password: 'password123' },
    })
    expect(again.statusCode).toBe(409)
    expect(expectOk(await admin.get('/api/v1/me')).user.email).toBe(ADMIN.email)
  })

  it('rejects an unknown timezone in setup', async () => {
    const res = await new Client(h.app).post('/api/v1/setup', {
      churchName: 'X',
      timezone: 'Mars/Olympus',
      publicUrl: 'https://x.example',
      admin: { name: 'X', email: 'x@example.org', password: 'password123' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('logs in, enforces CSRF on mutations, and logs out', async () => {
    await setupAdmin(h)
    const c = new Client(h.app)
    expect(
      (
        await c.post('/api/v1/auth/login', {
          email: ADMIN.email,
          password: 'wrong',
        })
      ).statusCode,
    ).toBe(401)
    expect(
      (
        await c.post('/api/v1/auth/login', {
          email: 'ALEX@example.org',
          password: ADMIN.password,
        })
      ).statusCode,
    ).toBe(200)
    // The session cookie is httpOnly and SameSite=Lax.
    const res = await new Client(h.app).post('/api/v1/auth/login', {
      email: ADMIN.email,
      password: ADMIN.password,
    })
    expect(String(res.headers['set-cookie'])).toMatch(/HttpOnly/i)
    expect(String(res.headers['set-cookie'])).toMatch(/SameSite=Lax/i)

    const token = c.csrf
    c.csrf = null
    expect((await c.post('/api/v1/roles', { name: 'Sound' })).statusCode).toBe(
      403,
    )
    c.csrf = 'nope'
    expect((await c.post('/api/v1/roles', { name: 'Sound' })).statusCode).toBe(
      403,
    )
    c.csrf = token
    expect((await c.post('/api/v1/roles', { name: 'Sound' })).statusCode).toBe(
      200,
    )

    await c.post('/api/v1/auth/logout')
    expect((await c.get('/api/v1/me')).statusCode).toBe(401)
  })

  it('forces a password change for admins created with a temporary password', async () => {
    const admin = await setupAdmin(h)
    expectOk(
      await admin.post('/api/v1/users', {
        name: 'Kira',
        email: 'kira@example.org',
        tempPassword: 'temporary-pass',
      }),
    )
    const kira = new Client(h.app)
    const login = expectOk(
      await kira.post('/api/v1/auth/login', {
        email: 'kira@example.org',
        password: 'temporary-pass',
      }),
    )
    expect(login.user.mustChangePassword).toBe(true)
    expect((await kira.get('/api/v1/roles')).statusCode).toBe(403)
    expect(
      (
        await kira.post('/api/v1/me/password', {
          currentPassword: 'temporary-pass',
          newPassword: 'temporary-pass',
        })
      ).statusCode,
    ).toBe(400)
    const changed = expectOk(
      await kira.post('/api/v1/me/password', {
        currentPassword: 'temporary-pass',
        newPassword: 'kiras-own-password',
      }),
    )
    expect(changed.user.mustChangePassword).toBe(false)
    expect((await kira.get('/api/v1/roles')).statusCode).toBe(200)
  })

  it('protects the last active admin and self-deletion', async () => {
    const admin = await setupAdmin(h)
    const me = expectOk(await admin.get('/api/v1/me')).user
    expect((await admin.del(`/api/v1/users/${me.id}`)).statusCode).toBe(400)
    expect(
      (await admin.patch(`/api/v1/users/${me.id}`, { disabled: true }))
        .statusCode,
    ).toBe(400)
    const kira = expectOk(
      await admin.post('/api/v1/users', {
        name: 'Kira',
        email: 'kira@example.org',
        tempPassword: 'temporary-pass',
      }),
    )
    expect(
      (
        await admin.post('/api/v1/users', {
          name: 'Dup',
          email: 'kira@example.org',
          tempPassword: 'temporary-pass',
        })
      ).statusCode,
    ).toBe(409)
    expect(
      expectOk(
        await admin.patch(`/api/v1/users/${kira.id}`, { disabled: true }),
      ).disabled,
    ).toBe(true)
    const k = new Client(h.app)
    expect(
      (
        await k.post('/api/v1/auth/login', {
          email: 'kira@example.org',
          password: 'temporary-pass',
        })
      ).statusCode,
    ).toBe(401)
    expectOk(await admin.patch(`/api/v1/users/${kira.id}`, { disabled: false }))
    expectOk(await admin.del(`/api/v1/users/${kira.id}`))
    expect(expectOk(await admin.get('/api/v1/users'))).toHaveLength(1)
  })

  it('writes an audit entry for user changes', async () => {
    const admin = await setupAdmin(h)
    await admin.post('/api/v1/users', {
      name: 'Kira',
      email: 'kira@example.org',
      tempPassword: 'temporary-pass',
    })
    const entries = await h.ctx.c.auditLog
      .find({ action: 'user.create' })
      .toArray()
    expect(entries).toHaveLength(1)
    expect(entries[0]!.actor.label).toBe(ADMIN.email)
  })
})
