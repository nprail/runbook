import { ObjectId } from 'mongodb'
import { DEFAULT_SETTINGS, type Settings } from '@runbook/contract'
import { toLocal } from '@runbook/contract/time'
import type { AuditDoc, Collections, Database, SettingsDoc } from '../db.ts'
import { EventBus } from './events.ts'

export interface Clock {
  now(): Date
}
export const systemClock: Clock = { now: () => new Date() }

export type Actor = AuditDoc['actor']

/** What a leader's phone or computer is told (web push). */
export interface Notice {
  kind: 'help' | 'report' | 'behind'
  title: string
  body: string
  /** Path in the web app to open when tapped. */
  url: string
  /** Notices with the same tag replace each other on the device. */
  tag: string
}

export class AppContext {
  readonly c: Collections
  readonly bus = new EventBus()
  private settingsCache: SettingsDoc | null = null
  /** Set by the push module; a no-op until then (and in most tests). */
  notifyHook: ((n: Notice) => Promise<void>) | null = null
  /** Web push, once started (see lib/push.ts). */
  push: import('./push.ts').Push | null = null

  constructor(
    readonly database: Database,
    readonly campusId: ObjectId,
    readonly dataDir: string,
    readonly clock: Clock = systemClock,
  ) {
    this.c = database.c
  }

  now(): Date {
    return this.clock.now()
  }

  async settings(): Promise<Settings> {
    if (!this.settingsCache) {
      this.settingsCache = await this.c.settings.findOne({
        campusId: this.campusId,
      })
    }
    if (!this.settingsCache) {
      // Before setup: sensible placeholders so time math still works.
      return {
        churchName: 'Runbook',
        timezone: 'UTC',
        publicUrl: 'http://localhost:3000',
        ...DEFAULT_SETTINGS,
      }
    }
    const {
      _id,
      campusId: _c,
      createdAt: _a,
      updatedAt: _u,
      ...rest
    } = this.settingsCache
    return { ...DEFAULT_SETTINGS, ...rest }
  }

  /** Tell leaders about something, without delaying or failing the request. */
  notify(n: Notice): Promise<void> {
    const hook = this.notifyHook
    if (!hook) return Promise.resolve()
    return hook(n).catch(() => undefined)
  }

  invalidateSettings(): void {
    this.settingsCache = null
  }

  async nowLocal(): Promise<string> {
    const s = await this.settings()
    return toLocal(this.now(), s.timezone)
  }

  async toLocal(instant: Date): Promise<string> {
    return toLocal(instant, (await this.settings()).timezone)
  }

  base<T extends object>(doc: T) {
    const now = this.now()
    return {
      _id: new ObjectId(),
      campusId: this.campusId,
      createdAt: now,
      updatedAt: now,
      ...doc,
    }
  }

  async audit(
    actor: Actor,
    action: string,
    target: { kind: string; id: ObjectId | null },
    data: Record<string, unknown> = {},
  ) {
    await this.c.auditLog.insertOne({
      _id: new ObjectId(),
      campusId: this.campusId,
      at: this.now(),
      actor,
      action,
      target,
      data,
    })
  }
}

/** The single campus of a v1 install. Every record still carries campusId (spec 3). */
export async function ensureCampus(c: Collections): Promise<ObjectId> {
  const existing = await c.campuses.findOne({}, { sort: { createdAt: 1 } })
  if (existing) return existing._id
  const _id = new ObjectId()
  await c.campuses.insertOne({ _id, name: 'Main', createdAt: new Date() })
  return _id
}

export function oid(id: string): ObjectId {
  return new ObjectId(id)
}
