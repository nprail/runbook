import { describe, expect, it } from 'vitest'
import {
  deviceLabel,
  pushSupport,
  SUPPORT_TEXT,
} from '../src/admin/NotificationsCard'
import { stepOffset } from '../src/admin/ServiceSteps'
import { leadLabel, shortDate } from '../src/admin/TrendsPage'
import { nextTheme } from '../src/lib/theme'
import { helpStatusText } from '../src/runner/Help'

const env = {
  isSecureContext: true,
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Chrome/140 Safari/605.1.15',
  maxTouchPoints: 0,
  standalone: false,
  hasServiceWorker: true,
  hasPushManager: true,
  hasNotification: true,
  permission: 'default' as NotificationPermission,
}
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'

describe('push support', () => {
  it('explains why a device can’t get notifications', () => {
    expect(pushSupport(env)).toBe('ok')
    expect(pushSupport({ ...env, isSecureContext: false })).toBe('insecure')
    expect(pushSupport({ ...env, userAgent: IPHONE })).toBe('ios-home-screen')
    // iPad reports itself as a Mac with touch.
    expect(pushSupport({ ...env, maxTouchPoints: 5 })).toBe('ios-home-screen')
    expect(pushSupport({ ...env, userAgent: IPHONE, standalone: true })).toBe(
      'ok',
    )
    expect(pushSupport({ ...env, hasPushManager: false })).toBe('unsupported')
    expect(pushSupport({ ...env, permission: 'denied' })).toBe('denied')
    expect(SUPPORT_TEXT['ios-home-screen']).toMatch(/Add to Home Screen/)
  })
  it('names the device', () => {
    expect(deviceLabel(IPHONE)).toBe('iPhone')
    expect(deviceLabel(env.userAgent)).toBe('Chrome on Mac')
  })
})

describe('feature helpers', () => {
  it('one-off step deadlines', () => {
    expect(stepOffset('setup', '20', 'before')).toBe(-20)
    expect(stepOffset('service', '5', 'after')).toBe(5)
    expect(stepOffset('shutdown', '15', 'before')).toBe(15)
    expect(stepOffset('setup', '', 'before')).toBeNull()
    expect(stepOffset('setup', '-3', 'before')).toBeNull()
  })
  it('trend labels', () => {
    expect(shortDate('2026-12-07T09:00')).toBe('12/7')
    expect(leadLabel(12)).toBe('12 min early')
    expect(leadLabel(-5)).toBe('5 min late')
    expect(leadLabel(0)).toBe('On time')
    expect(leadLabel(null)).toBe('Not finished')
  })
  it('theme cycles and help status reads plainly', () => {
    expect(nextTheme('system')).toBe('light')
    expect(nextTheme('light')).toBe('dark')
    expect(nextTheme('dark')).toBe('system')
    const base = {
      id: 'a',
      serviceId: 'a',
      runId: 'a',
      roleId: 'a',
      roleName: 'Sound',
      itemId: null,
      itemTitle: null,
      message: null,
      createdAt: '',
      acknowledgedAt: null,
      resolvedAt: null,
    }
    expect(
      helpStatusText({ ...base, status: 'open', acknowledgedBy: null }),
    ).toMatch(/Help is coming/)
    expect(
      helpStatusText({
        ...base,
        status: 'acknowledged',
        acknowledgedBy: 'Alex Rivera',
      }),
    ).toBe('Alex Rivera is on the way.')
  })
})
