import { describe, expect, it } from 'vitest'
import { parsePastedList } from '../src/admin/RolesPage'
import { embedUrl } from '../src/admin/TrainingPage'
import { formatCode } from '../src/admin/KiosksPage'
import { generateTempPassword } from '../src/admin/UsersPage'
import {
  dueLabel,
  phaseComplete,
  pickPhase,
  serviceLine,
} from '../src/runner/RunnerView'
import { phaseTimes } from '../src/admin/DashboardPage'
import { isDirectVideo } from '../src/admin/TrainingPage'
import { normalizeCode } from '../src/runner/pages'
import type { RunnerCurrent } from '../src/api/types'

describe('parsePastedList', () => {
  it('strips bullets, numbers and checkboxes and marks required lines', () => {
    const items = parsePastedList(
      '- Power on Mac\n2. Open playlist (required)\n\n[ ] ! Test macros\n• Clear to logo',
      'setup',
      false,
    )
    expect(items.map((i) => i.title)).toEqual([
      'Power on Mac',
      'Open playlist',
      'Test macros',
      'Clear to logo',
    ])
    expect(items.map((i) => i.required)).toEqual([false, true, true, false])
    expect(items.every((i) => i.phase === 'setup')).toBe(true)
  })
  it('applies the default required flag', () => {
    expect(
      parsePastedList('a\nb', 'shutdown', true).every((i) => i.required),
    ).toBe(true)
  })
})

describe('embedUrl', () => {
  it('turns YouTube and Vimeo links into embeds', () => {
    expect(embedUrl('https://www.youtube.com/watch?v=abc123')).toBe(
      'https://www.youtube-nocookie.com/embed/abc123',
    )
    expect(embedUrl('https://youtu.be/xyz')).toBe(
      'https://www.youtube-nocookie.com/embed/xyz',
    )
    expect(embedUrl('https://vimeo.com/76979871')).toBe(
      'https://player.vimeo.com/video/76979871',
    )
  })
  it('returns null for other links', () => {
    expect(embedUrl('https://example.org/video.mp4')).toBeNull()
    expect(embedUrl('not a url')).toBeNull()
  })
})

describe('codes and passwords', () => {
  it('formats and normalizes pairing codes', () => {
    expect(formatCode('K7QM4XD2')).toBe('K7QM 4XD2')
    expect(normalizeCode(' k7qm-4xd2 ')).toBe('K7QM4XD2')
  })
  it('generates readable temporary passwords', () => {
    const p = generateTempPassword()
    expect(p).toMatch(/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/)
    expect(p).not.toMatch(/[01ilo]/)
  })
})

describe('runner helpers', () => {
  const base = { dueOffsetMin: -30, phase: 'setup' as const }
  it('labels deadlines', () => {
    expect(
      dueLabel({ ...base, dueState: 'overdue', minutesUntilDue: -4 }, false),
    ).toEqual({ text: 'Overdue 4 min', tone: 'bad' })
    expect(
      dueLabel({ ...base, dueState: 'soon', minutesUntilDue: 2 }, false),
    ).toEqual({ text: 'Due in 2 min', tone: 'warn' })
    expect(
      dueLabel({ ...base, dueState: 'upcoming', minutesUntilDue: 12 }, false)
        .text,
    ).toBe('Due in 12 min')
    expect(
      dueLabel({ ...base, dueState: 'upcoming', minutesUntilDue: 600 }, false)
        .text,
    ).toBe('30 min before start')
    expect(
      dueLabel(
        {
          ...base,
          dueState: 'none',
          minutesUntilDue: null,
          dueOffsetMin: null,
        },
        false,
      ).text,
    ).toBe('No deadline')
    expect(
      dueLabel({ ...base, dueState: 'overdue', minutesUntilDue: -4 }, true),
    ).toEqual({ text: 'Done', tone: 'ok' })
  })

  it('opens on the first phase with work left', () => {
    const item = (itemId: string, phase: 'setup' | 'service' | 'shutdown') =>
      ({ itemId, phase }) as RunnerCurrent['items'][number]
    const data = {
      items: [item('a', 'setup'), item('b', 'service'), item('c', 'shutdown')],
      run: { items: { a: { done: true } } },
    } as unknown as RunnerCurrent
    expect(pickPhase(data)).toBe('service')
    expect(
      pickPhase({
        ...data,
        run: {
          items: { a: { done: true }, b: { done: true }, c: { done: true } },
        },
      } as unknown as RunnerCurrent),
    ).toBe('setup')
  })

  it('describes the service timing', () => {
    const s = {
      name: 'Sunday 9:00 AM',
      startLocal: '2026-12-13T09:00',
      status: 'upcoming' as const,
      minutesUntilStart: 38,
      minutesUntilEnd: 113,
    }
    expect(serviceLine(s)).toBe('Sunday 9:00 AM · starts in 38 min')
    expect(serviceLine({ ...s, minutesUntilStart: -10 })).toBe(
      'Sunday 9:00 AM · in progress',
    )
    expect(serviceLine({ ...s, status: 'closed' })).toBe(
      'Sunday 9:00 AM · closed',
    )
    expect(serviceLine({ ...s, name: 'Christmas Eve' })).toBe(
      'Christmas Eve · Sun, Dec 13 9:00 AM · starts in 38 min',
    )
  })
})

describe('phaseComplete', () => {
  const data = {
    items: [
      { itemId: 'a', phase: 'setup' },
      { itemId: 'b', phase: 'setup' },
      { itemId: 'c', phase: 'service' },
    ],
    run: { items: { a: { done: true }, b: { done: true } } },
  } as unknown as RunnerCurrent
  it('is true only when every item in the phase is checked', () => {
    expect(phaseComplete(data, 'setup')).toBe(true)
    expect(phaseComplete(data, 'service')).toBe(false)
  })
  it('is false for an empty phase', () => {
    expect(phaseComplete(data, 'shutdown')).toBe(false)
  })
})

describe('phaseTimes', () => {
  it('describes when each phase finished against its anchor', () => {
    expect(phaseTimes({ setup: 28, service: -5, shutdown: null })).toBe(
      'Setup 28 min before start · Service 5 min after start · Shutdown not finished',
    )
  })
})

describe('isDirectVideo', () => {
  it('recognises video files but not pages', () => {
    expect(isDirectVideo('https://cdn.example.org/intro.mp4')).toBe(true)
    expect(isDirectVideo('https://cdn.example.org/a.webm?t=1')).toBe(true)
    expect(isDirectVideo('https://example.org/guide')).toBe(false)
  })
})
