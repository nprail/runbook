import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { LightMyRequestResponse } from 'fastify'
import { inject } from 'vitest'
import { buildApp, type Api } from '../src/app.ts'
import { connect, ensureIndexes, type Database } from '../src/db.ts'
import { AppContext, ensureCampus } from '../src/lib/context.ts'

export class FakeClock {
  constructor(public current: Date) {}
  now() {
    return new Date(this.current)
  }
  set(iso: string) {
    this.current = new Date(iso)
  }
  advance(minutes: number) {
    this.current = new Date(this.current.getTime() + minutes * 60_000)
  }
}

export interface Harness {
  app: Api
  ctx: AppContext
  clock: FakeClock
  db: Database
  dataDir: string
  close(): Promise<void>
}

/** Monday Dec 14 2026, 13:00 UTC = 8:00 AM in Indianapolis. */
export const DEFAULT_NOW = '2026-12-14T13:00:00Z'

export async function makeHarness(now = DEFAULT_NOW): Promise<Harness> {
  const base = inject('mongoUri')
  const url = `${base.replace(/\/?(\?.*)?$/, '')}/rb_${randomUUID().slice(0, 8)}`
  const db = await connect(url)
  await ensureIndexes(db.c)
  const campusId = await ensureCampus(db.c)
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'runbook-test-'))
  const clock = new FakeClock(new Date(now))
  const ctx = new AppContext(db, campusId, dataDir, clock)
  const app = await buildApp({
    ctx,
    cookieSecret: 'test-secret-test-secret-test-secret',
    logger: false,
  })
  await app.ready()
  return {
    app,
    ctx,
    clock,
    db,
    dataDir,
    async close() {
      await app.close()
      await db.db.dropDatabase()
      await db.client.close()
      await fs.rm(dataDir, { recursive: true, force: true })
    },
  }
}

/** A tiny cookie-carrying client around app.inject. */
export class Client {
  cookies = new Map<string, string>()
  csrf: string | null = null
  headers: Record<string, string> = {}
  constructor(private app: Api) {}

  async req(
    method: string,
    url: string,
    body?: unknown,
    extra: Record<string, string> = {},
  ): Promise<LightMyRequestResponse> {
    const res = await this.app.inject({
      method: method as 'GET',
      url,
      payload: body === undefined ? undefined : (body as object),
      headers: {
        ...(this.cookies.size
          ? {
              cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
            }
          : {}),
        ...(this.csrf && method !== 'GET' ? { 'x-csrf-token': this.csrf } : {}),
        ...this.headers,
        ...extra,
      },
    })
    const set = res.headers['set-cookie']
    for (const c of Array.isArray(set) ? set : set ? [set] : []) {
      const [pair] = c.split(';')
      const [k, ...v] = pair!.split('=')
      const value = v.join('=')
      if (!value || /expires=Thu, 01 Jan 1970/i.test(c)) this.cookies.delete(k!)
      else this.cookies.set(k!, value)
    }
    const data = res.headers['content-type']?.toString().includes('json')
      ? res.json()
      : null
    if (data?.csrfToken) this.csrf = data.csrfToken
    return res
  }
  get = (url: string, extra?: Record<string, string>) =>
    this.req('GET', url, undefined, extra)
  post = (url: string, body?: unknown) => this.req('POST', url, body ?? {})
  put = (url: string, body?: unknown) => this.req('PUT', url, body ?? {})
  patch = (url: string, body?: unknown) => this.req('PATCH', url, body ?? {})
  del = (url: string) => this.req('DELETE', url)
}

export const ADMIN = {
  name: 'Alex Rivera',
  email: 'alex@example.org',
  password: 'correct-horse-staple',
}

export async function setupAdmin(
  h: Harness,
  opts: { timezone?: string } = {},
): Promise<Client> {
  const c = new Client(h.app)
  const res = await c.post('/api/v1/setup', {
    churchName: 'Riverside Church',
    timezone: opts.timezone ?? 'America/Indiana/Indianapolis',
    publicUrl: 'https://runbook.example.org',
    admin: ADMIN,
  })
  if (res.statusCode !== 200) throw new Error(`setup failed: ${res.body}`)
  return c
}

export function expectOk(res: LightMyRequestResponse) {
  if (res.statusCode >= 300) throw new Error(`${res.statusCode}: ${res.body}`)
  return res.json()
}

/** Create a role with a published template. Items: [phase, title, required, dueOffsetMin]. */
export async function createRole(
  c: Client,
  name: string,
  items: [string, string, boolean, number | null][],
): Promise<{ id: string; itemIds: string[] }> {
  const role = expectOk(await c.post('/api/v1/roles', { name }))
  const tpl = expectOk(
    await c.put(`/api/v1/roles/${role.id}/template`, {
      items: items.map(([phase, title, required, dueOffsetMin]) => ({
        phase,
        title,
        required,
        dueOffsetMin,
      })),
    }),
  )
  expectOk(await c.post(`/api/v1/roles/${role.id}/template/publish`))
  return {
    id: role.id,
    itemIds: tpl.items.map((i: { itemId: string }) => i.itemId),
  }
}
