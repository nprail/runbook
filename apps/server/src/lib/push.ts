import fs from 'node:fs/promises'
import path from 'node:path'
import {
  generateVAPIDKeys,
  sendNotification,
  type PushSubscription,
  type SendOptions,
  type SendResult,
} from 'web-push'
import type { PushSubscriptionDoc } from '../db.ts'
import type { AppContext, Notice } from './context.ts'
import { buildDashboard } from './views.ts'

/**
 * Web push to leaders' devices. Standard Web Push (RFC 8030/8291/8292): the
 * server signs messages with its own VAPID key pair, generated on first run and
 * kept in the data folder. No account with any service is needed; the browser
 * maker's push relay (FCM, Mozilla, Apple) delivers to the device.
 */
export interface VapidKeys {
  publicKey: string
  privateKey: string
}

export async function loadVapidKeys(dataDir: string): Promise<VapidKeys> {
  const file = path.join(dataDir, 'vapid.json')
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as VapidKeys
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  await fs.mkdir(dataDir, { recursive: true })
  const keys = generateVAPIDKeys()
  await fs
    .writeFile(file, JSON.stringify(keys, null, 2), { mode: 0o600, flag: 'wx' })
    .catch((err) => {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    })
  return JSON.parse(await fs.readFile(file, 'utf8')) as VapidKeys
}

export type Sender = (
  sub: PushSubscription,
  payload: string,
  opts: SendOptions,
) => Promise<SendResult>

export class Push {
  constructor(
    private ctx: AppContext,
    readonly keys: VapidKeys,
    private sender: Sender = sendNotification,
  ) {}

  /** Route ctx.notify() to subscribed devices. */
  install(): this {
    this.ctx.push = this
    this.ctx.notifyHook = async (n) => {
      await this.broadcast(n)
    }
    return this
  }

  async broadcast(n: Notice): Promise<number> {
    const subs = await this.ctx.c.pushSubscriptions
      .find({ campusId: this.ctx.campusId, [`prefs.${n.kind}`]: true })
      .toArray()
    if (!subs.length) return 0
    const users = await this.ctx.c.users
      .find({
        _id: { $in: subs.map((s) => s.userId) },
        disabledAt: null,
      })
      .toArray()
    const active = subs.filter((s) => users.some((u) => u._id.equals(s.userId)))
    const results = await Promise.all(active.map((s) => this.send(s, n)))
    return results.filter(Boolean).length
  }

  /** Send one notice to one device. Returns whether the push relay accepted it. */
  async send(sub: PushSubscriptionDoc, n: Notice): Promise<boolean> {
    const settings = await this.ctx.settings()
    const user = await this.ctx.c.users.findOne({ _id: sub.userId })
    // VAPID asks for a contact: the public https address, else the admin's email.
    const subject = settings.publicUrl.startsWith('https://')
      ? settings.publicUrl
      : `mailto:${user?.email ?? 'admin@example.org'}`
    const payload = JSON.stringify({
      title: n.title,
      body: n.body,
      url: n.url,
      tag: n.tag,
      church: settings.churchName,
    })
    try {
      await this.sender({ endpoint: sub.endpoint, keys: sub.keys }, payload, {
        vapidDetails: { subject, ...this.keys },
        TTL: 60 * 60,
        urgency: n.kind === 'report' ? 'normal' : 'high',
        timeout: 10_000,
      })
      await this.ctx.c.pushSubscriptions.updateOne(
        { _id: sub._id },
        { $set: { lastSuccessAt: this.ctx.now(), failures: 0 } },
      )
      return true
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode
      // 404/410: the browser dropped the subscription. Others: count and give up after a while.
      if (status === 404 || status === 410) {
        await this.ctx.c.pushSubscriptions.deleteOne({ _id: sub._id })
      } else {
        const res = await this.ctx.c.pushSubscriptions.findOneAndUpdate(
          { _id: sub._id },
          { $inc: { failures: 1 } },
          { returnDocument: 'after' },
        )
        if (res && res.failures >= 20)
          await this.ctx.c.pushSubscriptions.deleteOne({ _id: sub._id })
      }
      return false
    }
  }

  /**
   * Scheduler step: tell leaders once when a role falls behind or hasn't started
   * by its deadline (the same rules as the dashboard's Attention panel).
   */
  async checkBehind(): Promise<void> {
    if (
      !(await this.ctx.c.pushSubscriptions.countDocuments(
        { campusId: this.ctx.campusId, 'prefs.behind': true },
        { limit: 1 },
      ))
    )
      return
    const dash = await buildDashboard(this.ctx)
    if (!dash.service) return
    for (const a of dash.attention) {
      if (a.severity !== 'high' || !a.roleId) continue
      if (a.kind !== 'overdue' && a.kind !== 'no_activity') continue
      const key = `${dash.service.id}:${a.kind}:${a.roleId}`
      try {
        await this.ctx.c.pushLog.insertOne({ _id: key, at: this.ctx.now() })
      } catch {
        continue // already sent
      }
      await this.broadcast({
        kind: 'behind',
        title: a.title,
        body: a.detail,
        url: '/admin',
        tag: `behind-${a.roleId}`,
      })
    }
  }
}

/** Install push and check for roles falling behind every minute. */
export async function startPush(
  ctx: AppContext,
  log: { error: (o: unknown, m: string) => void },
  intervalMs = 60_000,
): Promise<{ push: Push; stop: () => void }> {
  const push = new Push(ctx, await loadVapidKeys(ctx.dataDir)).install()
  let running = false
  const t = setInterval(async () => {
    if (running) return
    running = true
    try {
      if (await ctx.c.settings.findOne({ campusId: ctx.campusId }))
        await push.checkBehind()
    } catch (err) {
      log.error({ err }, 'push check failed')
    } finally {
      running = false
    }
  }, intervalMs)
  t.unref()
  return { push, stop: () => clearInterval(t) }
}
