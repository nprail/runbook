/**
 * Floating local time helpers (spec 6.1).
 *
 * Service times are zone-agnostic strings like `2026-12-14T09:00`. They are never
 * converted to UTC. All arithmetic here treats them as plain wall-clock values: we
 * parse them as if they were UTC purely as a calculator, add minutes, and format
 * them back. The campus timezone is only used by `toLocal` to turn a real instant
 * into the campus wall clock.
 */

export const LOCAL_DATE_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/
export const LOCAL_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

function parse(local: string): number {
  const m = LOCAL_DATE_TIME_RE.exec(local)
  if (!m) throw new Error(`Invalid local date-time: ${local}`)
  const [, y, mo, d, h, mi] = m.map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ]
  return Date.UTC(y, mo - 1, d, h, mi)
}

function format(ms: number): string {
  const d = new Date(ms)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

export function isLocalDateTime(s: string): boolean {
  if (!LOCAL_DATE_TIME_RE.test(s)) return false
  // Reject impossible calendar values like 2026-02-30 by round-tripping.
  return format(parse(s)) === s
}

/** Add (or subtract) minutes on the wall clock. */
export function addMinutes(local: string, minutes: number): string {
  return format(parse(local) + minutes * 60_000)
}

/** Whole minutes from `a` to `b` on the wall clock (b - a). */
export function diffMinutes(a: string, b: string): number {
  return Math.round((parse(b) - parse(a)) / 60_000)
}

export function compareLocal(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Day of week (0 = Sunday) for the date part of a local string. */
export function weekdayOf(local: string): number {
  return new Date(parse(local)).getUTCDay()
}

export function datePart(local: string): string {
  return local.slice(0, 10)
}

export function combine(date: string, time: string): string {
  return `${date}T${time}`
}

/** Convert a real instant to the wall-clock time in an IANA timezone. */
export function toLocal(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00'
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
]
const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

export function weekdayName(i: number, short = false): string {
  return (short ? WEEKDAYS_SHORT : WEEKDAYS)[i] ?? ''
}

/** "9:00 AM" from "09:00" or a local date-time. */
export function formatClock(localOrTime: string): string {
  const time = localOrTime.length > 5 ? localOrTime.slice(11, 16) : localOrTime
  const [hs, ms] = time.split(':')
  const h = Number(hs)
  const suffix = h < 12 ? 'AM' : 'PM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${ms} ${suffix}`
}

/** "Sun, Dec 14" */
export function formatDay(local: string): string {
  const d = new Date(parse(local))
  return `${WEEKDAYS_SHORT[d.getUTCDay()]}, ${MONTHS_SHORT[d.getUTCMonth()]} ${d.getUTCDate()}`
}

/** "Sun, Dec 14 · 9:00 to 10:15 AM" */
export function formatRange(start: string, end?: string | null): string {
  const day = formatDay(start)
  if (!end) return `${day} · ${formatClock(start)}`
  const s = formatClock(start)
  const e = formatClock(end)
  const sameSuffix =
    s.slice(-2) === e.slice(-2) && datePart(start) === datePart(end)
  return `${day} · ${sameSuffix ? s.slice(0, -3) : s} to ${e}`
}

/** "in 38 min", "2 h 5 min ago" relative wording for a minute delta. */
export function formatRelativeMinutes(minutes: number): string {
  const abs = Math.abs(minutes)
  const h = Math.floor(abs / 60)
  const m = abs % 60
  const body = h > 0 ? (m > 0 ? `${h} h ${m} min` : `${h} h`) : `${m} min`
  if (minutes === 0) return 'now'
  return minutes > 0 ? `in ${body}` : `${body} ago`
}

/** Human label for an item deadline offset relative to its anchor. */
export function formatOffset(
  dueOffsetMin: number | null | undefined,
  phase: 'setup' | 'service' | 'shutdown',
): string {
  if (dueOffsetMin === null || dueOffsetMin === undefined) return 'No deadline'
  const anchor = phase === 'shutdown' ? 'end' : 'start'
  if (dueOffsetMin === 0) return `At ${anchor}`
  const abs = Math.abs(dueOffsetMin)
  return `${abs} min ${dueOffsetMin < 0 ? 'before' : 'after'} ${anchor}`
}
