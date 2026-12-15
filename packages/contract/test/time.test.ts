import { describe, expect, it } from 'vitest'
import {
  addMinutes,
  diffMinutes,
  formatClock,
  formatOffset,
  formatRange,
  formatRelativeMinutes,
  isLocalDateTime,
  toLocal,
  weekdayOf,
} from '../src/time.ts'
import { LocalDateTime } from '../src/index.ts'

describe('floating local time', () => {
  it('adds minutes across a day boundary', () => {
    expect(addMinutes('2026-12-14T23:30', 45)).toBe('2026-12-15T00:15')
    expect(addMinutes('2026-12-14T09:00', -45)).toBe('2026-12-14T08:15')
  })

  it('keeps wall-clock time across US daylight-saving boundaries', () => {
    // Spring forward (Mar 8 2026) and fall back (Nov 1 2026): a 9:00 service stays 9:00.
    expect(addMinutes('2026-03-07T09:00', 24 * 60)).toBe('2026-03-08T09:00')
    expect(addMinutes('2026-10-31T09:00', 24 * 60)).toBe('2026-11-01T09:00')
    expect(diffMinutes('2026-03-08T01:00', '2026-03-08T04:00')).toBe(180)
  })

  it('allows the nonexistent and repeated local hours as plain strings', () => {
    expect(isLocalDateTime('2026-03-08T02:30')).toBe(true)
    expect(isLocalDateTime('2026-11-01T01:30')).toBe(true)
  })

  it('rejects offsets, Z suffixes and impossible dates', () => {
    expect(isLocalDateTime('2026-12-14T09:00Z')).toBe(false)
    expect(isLocalDateTime('2026-12-14T09:00-05:00')).toBe(false)
    expect(isLocalDateTime('2026-02-30T09:00')).toBe(false)
    expect(LocalDateTime.safeParse('2026-12-14T09:00:00.000Z').success).toBe(
      false,
    )
  })

  it('converts real instants to campus wall time in several zones', () => {
    const instant = new Date('2026-12-14T14:22:00Z')
    expect(toLocal(instant, 'America/Indiana/Indianapolis')).toBe(
      '2026-12-14T09:22',
    )
    expect(toLocal(instant, 'America/Los_Angeles')).toBe('2026-12-14T06:22')
    expect(toLocal(instant, 'Europe/London')).toBe('2026-12-14T14:22')
    expect(toLocal(instant, 'Asia/Kolkata')).toBe('2026-12-14T19:52')
    expect(toLocal(instant, 'Australia/Sydney')).toBe('2026-12-15T01:22')
    // Summer: Indianapolis is UTC-4.
    expect(
      toLocal(new Date('2026-07-05T13:00:00Z'), 'America/Indiana/Indianapolis'),
    ).toBe('2026-07-05T09:00')
  })

  it('formats for display', () => {
    expect(formatClock('2026-12-14T09:00')).toBe('9:00 AM')
    expect(formatClock('18:30')).toBe('6:30 PM')
    expect(formatClock('00:05')).toBe('12:05 AM')
    expect(formatRange('2026-12-13T09:00', '2026-12-13T10:15')).toBe(
      'Sun, Dec 13 · 9:00 to 10:15 AM',
    )
    expect(formatRange('2026-12-13T11:00', '2026-12-13T12:15')).toBe(
      'Sun, Dec 13 · 11:00 AM to 12:15 PM',
    )
    expect(formatRelativeMinutes(38)).toBe('in 38 min')
    expect(formatRelativeMinutes(-125)).toBe('2 h 5 min ago')
    expect(formatOffset(-45, 'setup')).toBe('45 min before start')
    expect(formatOffset(15, 'shutdown')).toBe('15 min after end')
    expect(formatOffset(null, 'service')).toBe('No deadline')
    expect(weekdayOf('2026-12-13T09:00')).toBe(0)
  })
})
