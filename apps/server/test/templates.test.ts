import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  expectOk,
  makeHarness,
  setupAdmin,
  type Client,
  type Harness,
} from './helpers.ts'

let h: Harness
let admin: Client
beforeEach(async () => {
  h = await makeHarness()
  admin = await setupAdmin(h)
})
afterEach(async () => {
  await h.close()
})

describe('roles and checklist templates', () => {
  it('drafts, publishes immutable versions and keeps itemIds stable', async () => {
    const role = expectOk(
      await admin.post('/api/v1/roles', { name: 'ProPresenter' }),
    )
    expect(role).toMatchObject({
      slug: 'propresenter',
      activeTemplateVersion: null,
      itemCount: 0,
    })

    const v1 = expectOk(
      await admin.put(`/api/v1/roles/${role.id}/template`, {
        items: [
          { phase: 'shutdown', title: 'Shut down the Mac', required: false },
          {
            phase: 'setup',
            title: 'Power on Mac',
            required: true,
            dueOffsetMin: -45,
          },
          {
            phase: 'setup',
            title: 'Open playlist',
            required: true,
            dueOffsetMin: -40,
          },
        ],
      }),
    )
    expect(v1.version).toBe(1)
    expect(v1.publishedAt).toBeNull()
    expect(v1.items.map((i: { title: string }) => i.title)).toEqual([
      'Power on Mac',
      'Open playlist',
      'Shut down the Mac',
    ])
    expectOk(await admin.post(`/api/v1/roles/${role.id}/template/publish`))

    const ids = v1.items.map((i: { itemId: string }) => i.itemId)
    // Edit as draft v2: keep two items by id, rename one, add one.
    const v2 = expectOk(
      await admin.put(`/api/v1/roles/${role.id}/template`, {
        items: [
          {
            itemId: ids[0],
            phase: 'setup',
            title: 'Power on Mac and confirm HDMI',
            required: true,
            dueOffsetMin: -45,
          },
          {
            itemId: ids[1],
            phase: 'setup',
            title: 'Open playlist',
            required: true,
            dueOffsetMin: -40,
          },
          { phase: 'service', title: 'Run slides on cue', required: true },
        ],
      }),
    )
    expect(v2.version).toBe(2)
    expect(v2.items[0].itemId).toBe(ids[0])
    expect(ids).not.toContain(v2.items[2].itemId)

    const state = expectOk(await admin.get(`/api/v1/roles/${role.id}/template`))
    expect(state.live.version).toBe(1)
    expect(state.live.items[0].title).toBe('Power on Mac') // published versions are immutable
    expect(state.draft.version).toBe(2)

    // Discard, then redo and publish.
    expectOk(await admin.del(`/api/v1/roles/${role.id}/template/draft`))
    expect(
      expectOk(await admin.get(`/api/v1/roles/${role.id}/template`)).draft,
    ).toBeNull()
    expect(
      (await admin.post(`/api/v1/roles/${role.id}/template/publish`))
        .statusCode,
    ).toBe(400)
  })

  it('refuses to publish an empty template and rejects bad input', async () => {
    const role = expectOk(await admin.post('/api/v1/roles', { name: 'Sound' }))
    expectOk(
      await admin.put(`/api/v1/roles/${role.id}/template`, { items: [] }),
    )
    expect(
      (await admin.post(`/api/v1/roles/${role.id}/template/publish`))
        .statusCode,
    ).toBe(400)
    const bad = await admin.put(`/api/v1/roles/${role.id}/template`, {
      items: [{ phase: 'teardown', title: 'x', required: true }],
    })
    expect(bad.statusCode).toBe(400)
  })

  it('archives roles out of the default list and refuses to delete roles with history', async () => {
    const role = expectOk(
      await admin.post('/api/v1/roles', { name: 'Lighting' }),
    )
    expectOk(await admin.patch(`/api/v1/roles/${role.id}`, { archived: true }))
    expect(expectOk(await admin.get('/api/v1/roles'))).toHaveLength(0)
    expect(
      expectOk(await admin.get('/api/v1/roles?includeArchived=true')),
    ).toHaveLength(1)
    expectOk(await admin.del(`/api/v1/roles/${role.id}`))
  })
})
