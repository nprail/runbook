import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { redactUrl } from '../src/app.ts'
import { toCsv } from '../src/routes/export.ts'
import {
  Client,
  createRole,
  expectOk,
  makeHarness,
  setupAdmin,
  type Harness,
} from './helpers.ts'

const here = path.dirname(fileURLToPath(import.meta.url))

describe('openapi contract', () => {
  let h: Harness
  beforeAll(async () => {
    h = await makeHarness()
  })
  afterAll(async () => h.close())

  it('matches the committed snapshot (run `npm run gen:api` after intended changes)', async () => {
    const doc = h.app.swagger()
    const committed = JSON.parse(
      fs.readFileSync(
        path.join(here, '../../../packages/contract/openapi.json'),
        'utf8',
      ),
    )
    expect(JSON.parse(JSON.stringify(doc))).toEqual(committed)
  })

  it('serves the document and documents the runner endpoints', async () => {
    const doc = expectOk(await new Client(h.app).get('/api/v1/openapi.json'))
    for (const p of [
      '/api/v1/runner/current',
      '/api/v1/runner/runs/{runId}/items/{itemId}',
      '/api/v1/devices/pair',
      '/api/v1/server-info',
    ]) {
      expect(doc.paths[p]).toBeDefined()
    }
  })
})

describe('logging and export safety', () => {
  it('redacts role-link slugs and tokens from URLs', () => {
    expect(redactUrl('/r/k3F9aQxyzABCDEFGHIJKLm')).toBe('/r/[redacted]')
    expect(redactUrl('/api/v1/x?token=abc&b=1')).toBe(
      '/api/v1/x?token=[redacted]&b=1',
    )
  })

  it('escapes CSV and neutralizes formulas', () => {
    expect(toCsv([{ a: '=SUM(A1)', b: 'x, "y"', c: null }])).toBe(
      'a,b,c\n\'=SUM(A1),"x, ""y""",\n',
    )
  })
})

describe('training', () => {
  let h: Harness
  let admin: Client
  beforeAll(async () => {
    h = await makeHarness()
    admin = await setupAdmin(h)
  })
  afterAll(async () => h.close())

  it('attaches training to a role and an item and serves files only to that role', async () => {
    const pp = await createRole(admin, 'ProPresenter', [
      ['setup', 'Open playlist', true, -40],
    ])
    const sound = await createRole(admin, 'Sound', [
      ['setup', 'Check mics', true, -30],
    ])
    expectOk(
      await admin.post('/api/v1/services', {
        name: 'Sunday',
        startLocal: '2026-12-14T09:00',
      }),
    )

    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')
    const boundary = '----x'
    const payload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="guide.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
      ),
      pdf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ])
    const cookie = [...admin.cookies].map(([k, v]) => `${k}=${v}`).join('; ')
    const up = await h.app.inject({
      method: 'POST',
      url: '/api/v1/files',
      payload,
      headers: {
        'content-type': `multipart/form-data; boundary=${boundary}`,
        cookie,
        'x-csrf-token': admin.csrf!,
      },
    })
    const file = expectOk(up)
    expect(file).toMatchObject({ mime: 'application/pdf', name: 'guide.pdf' })

    const fake = Buffer.from('<script>alert(1)</script>')
    const bad = await h.app.inject({
      method: 'POST',
      url: '/api/v1/files',
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
        ),
        fake,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
      headers: {
        'content-type': `multipart/form-data; boundary=${boundary}`,
        cookie,
        'x-csrf-token': admin.csrf!,
      },
    })
    expect(bad.statusCode).toBe(415)

    expectOk(
      await admin.post('/api/v1/training', {
        type: 'file',
        title: 'Playlist guide',
        fileId: file.id,
        attachments: [{ roleId: pp.id, itemId: pp.itemIds[0] }],
      }),
    )
    expectOk(
      await admin.post('/api/v1/training', {
        type: 'markdown',
        title: 'Stage display',
        body: '# Layouts',
        attachments: [{ roleId: pp.id, itemId: null }],
      }),
    )
    expect(
      (
        await admin.post('/api/v1/training', {
          type: 'video',
          title: 'Missing url',
        })
      ).statusCode,
    ).toBe(400)

    const ppLink = expectOk(
      await admin.post('/api/v1/role-links', { roleId: pp.id }),
    )
    const soundLink = expectOk(
      await admin.post('/api/v1/role-links', { roleId: sound.id }),
    )
    const ppC = new Client(h.app)
    ppC.headers['x-role-link'] = ppLink.slug
    const soundC = new Client(h.app)
    soundC.headers['x-role-link'] = soundLink.slug

    const cur = expectOk(
      await ppC.get(`/api/v1/runner/current?roleId=${pp.id}`),
    )
    expect(cur.training.map((t: { title: string }) => t.title)).toEqual([
      'Playlist guide',
      'Stage display',
    ])
    expect(cur.items[0].trainingIds).toHaveLength(1)
    expect((await ppC.get(`/api/v1/runner/files/${file.id}`)).statusCode).toBe(
      200,
    )
    expect(
      (await soundC.get(`/api/v1/runner/files/${file.id}`)).statusCode,
    ).toBe(404)
    expect(
      expectOk(await soundC.get(`/api/v1/runner/current?roleId=${sound.id}`))
        .training,
    ).toEqual([])
  })
})
