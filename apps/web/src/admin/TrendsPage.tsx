import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { time } from '@runbook/contract'
import { api, unwrap } from '../api/client'
import type { Trends } from '../api/types'
import {
  Card,
  cx,
  Empty,
  ErrorBox,
  Loading,
  PageHeader,
  Tabs,
} from '../components/ui'

type TrendService = Trends['services'][number]

/** "Sun Dec 7 · 9:00 AM" → short axis label "12/7" plus a tooltip label. */
export function shortDate(local: string): string {
  const [, m, d] = local.slice(0, 10).split('-')
  return `${Number(m)}/${Number(d)}`
}

/** "12 min early", "5 min late", "on time". */
export function leadLabel(min: number | null): string {
  if (min === null) return 'Not finished'
  if (min === 0) return 'On time'
  return min > 0 ? `${min} min early` : `${-min} min late`
}

const WEEKS = [4, 8, 12, 26] as const

export function TrendsPage() {
  const [weeks, setWeeks] = useState<(typeof WEEKS)[number]>(8)
  const [asTable, setAsTable] = useState(false)
  const q = useQuery({
    queryKey: ['trends', weeks],
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/dashboard/trends', {
          params: { query: { weeks } },
        }),
      ),
  })
  const t = q.data
  return (
    <>
      <PageHeader
        eyebrow="Closed services"
        title="Trends"
        actions={
          <Tabs
            label="Time range"
            value={weeks}
            onChange={setWeeks}
            options={WEEKS.map((w) => ({ value: w, label: `${w} weeks` }))}
          />
        }
      />
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorBox error={q.error} />
      ) : !t || t.services.length === 0 ? (
        <Empty title="No closed services in this range">
          Trends fill in after a few services close. Try a longer range.
        </Empty>
      ) : (
        <>
          <section
            className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3.5"
            aria-label="Summary"
          >
            <Stat label="Services" value={String(t.summary.services)} />
            <Stat
              label="Average checked"
              value={t.summary.avgPct === null ? '—' : `${t.summary.avgPct}%`}
            />
            <Stat
              label="Setup finished"
              value={
                t.summary.avgSetupBeforeStartMin === null
                  ? '—'
                  : leadLabel(t.summary.avgSetupBeforeStartMin)
              }
              note="on average, last role to finish"
            />
            <Stat label="Reports" value={String(t.summary.reports)} />
            <Stat
              label="Help requests"
              value={String(t.summary.helpRequests)}
            />
          </section>

          <div className="flex flex-wrap gap-6">
            <Card className="flex min-w-0 flex-[2_1_420px] flex-col gap-3 p-[18px]">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-base font-semibold">
                  Steps checked per service
                </h2>
                <button
                  type="button"
                  className="min-h-11 text-sm font-semibold text-accent-2 underline"
                  onClick={() => setAsTable((v) => !v)}
                >
                  {asTable ? 'Show charts' : 'Show as table'}
                </button>
              </div>
              {asTable ? (
                <ServiceTable services={t.services} />
              ) : (
                <>
                  <LineChart
                    services={t.services}
                    values={t.services.map((s) => s.pct)}
                    label="Steps checked"
                    height={200}
                  />
                  <h2 className="mt-3 text-base font-semibold">
                    When Setup finished
                  </h2>
                  <p className="-mt-2 text-[13px] text-muted">
                    Minutes before the service started that the last role
                    finished Setup. Below the line means it finished late.
                  </p>
                  <LeadBars services={t.services} />
                </>
              )}
            </Card>
            <Card className="flex min-w-0 flex-[1_1_300px] flex-col gap-3 p-[18px]">
              <h2 className="text-base font-semibold">Most skipped steps</h2>
              {t.skipped.length === 0 ? (
                <div className="text-sm text-muted">
                  Every step was checked every time. Nice.
                </div>
              ) : (
                <ul className="flex flex-col gap-3" aria-label="Most skipped">
                  {t.skipped.map((s) => (
                    <li key={`${s.roleId}:${s.itemId}`}>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">
                          {s.title}
                        </span>
                        <span className="shrink-0 text-sm text-soft tabular-nums">
                          {s.skipped} of {s.of}
                        </span>
                      </div>
                      <div className="text-xs text-muted">{s.roleName}</div>
                      <div
                        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-hover"
                        aria-hidden
                      >
                        <div
                          className="h-full rounded-full bg-warn"
                          style={{ width: `${(s.skipped / s.of) * 100}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <section aria-label="By role" className="flex flex-col gap-3">
            <h2 className="text-base font-semibold">By role</h2>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3.5">
              {t.roles.map((r) => (
                <Card key={r.roleId} className="flex flex-col gap-2 p-4">
                  <div className="flex items-center gap-2">
                    <span
                      className="size-2.5 rounded-full"
                      style={{ background: r.color }}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate font-semibold">
                      {r.name}
                    </span>
                    <span className="text-sm font-semibold tabular-nums">
                      {r.avgPct === null ? '—' : `${r.avgPct}%`}
                    </span>
                  </div>
                  <LineChart
                    services={t.services}
                    values={r.points.map((p) => p.pct)}
                    label={`${r.name} steps checked`}
                    height={84}
                    compact
                  />
                  <div className="text-xs text-muted">
                    Setup: {leadLabel(r.avgSetupBeforeStartMin)} on average
                  </div>
                </Card>
              ))}
            </div>
          </section>
        </>
      )}
    </>
  )
}

function Stat({
  label,
  value,
  note,
}: {
  label: string
  value: string
  note?: string
}) {
  return (
    <Card className="p-4">
      <div className="text-[13px] text-muted">{label}</div>
      <div className="mt-1 text-2xl font-bold tracking-tight">{value}</div>
      {note && <div className="text-xs text-dim">{note}</div>}
    </Card>
  )
}

function ServiceTable({ services }: { services: TrendService[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] text-left text-sm">
        <thead className="text-[13px] text-muted">
          <tr>
            <th className="py-2 pr-3 font-medium">Service</th>
            <th className="py-2 pr-3 font-medium">Checked</th>
            <th className="py-2 pr-3 font-medium">Setup</th>
            <th className="py-2 pr-3 font-medium">Reports</th>
            <th className="py-2 font-medium">Help</th>
          </tr>
        </thead>
        <tbody>
          {[...services].reverse().map((s) => (
            <tr key={s.serviceId} className="border-t border-line">
              <td className="py-2 pr-3">
                <div className="font-medium">{s.name}</div>
                <div className="text-xs text-muted">
                  {time.formatRange(s.startLocal, null)}
                </div>
              </td>
              <td className="py-2 pr-3 tabular-nums">
                {s.pct === null ? '—' : `${s.pct}%`}
              </td>
              <td className="py-2 pr-3">
                {leadLabel(s.setupFinishedBeforeStartMin)}
              </td>
              <td className="py-2 pr-3 tabular-nums">{s.reports}</td>
              <td className="py-2 tabular-nums">{s.helpRequests}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const W = 600

/** A single-series 0–100% line with a hover crosshair and tooltip. */
function LineChart({
  services,
  values,
  label,
  height,
  compact,
}: {
  services: TrendService[]
  values: (number | null)[]
  label: string
  height: number
  compact?: boolean
}) {
  const [hover, setHover] = useState<number | null>(null)
  const pad = compact
    ? { l: 4, r: 4, t: 6, b: 6 }
    : { l: 36, r: 12, t: 10, b: 24 }
  const n = services.length
  const x = (i: number) =>
    pad.l +
    (n === 1 ? (W - pad.l - pad.r) / 2 : (i * (W - pad.l - pad.r)) / (n - 1))
  const y = (v: number) => pad.t + ((100 - v) / 100) * (height - pad.t - pad.b)
  // Break the line where a service has no data.
  const segments: string[] = []
  let cur = ''
  values.forEach((v, i) => {
    if (v === null) {
      if (cur) segments.push(cur)
      cur = ''
    } else cur += `${cur ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
  })
  if (cur) segments.push(cur)
  const step = n > 1 ? (W - pad.l - pad.r) / (n - 1) : W
  const labelEvery = Math.max(1, Math.ceil(n / 8))
  const h = hover !== null ? services[hover] : null
  return (
    <div className="relative" onMouseLeave={() => setHover(null)}>
      <svg
        viewBox={`0 0 ${W} ${height}`}
        className="block w-full"
        style={{ height }}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${label}: ${values
          .map(
            (v, i) => `${shortDate(services[i]!.startLocal)} ${v ?? 'none'}%`,
          )
          .join(', ')}`}
      >
        {!compact &&
          [0, 50, 100].map((g) => (
            <g key={g}>
              <line
                x1={pad.l}
                x2={W - pad.r}
                y1={y(g)}
                y2={y(g)}
                className="stroke-line"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
              <text
                x={pad.l - 6}
                y={y(g) + 4}
                textAnchor="end"
                className="fill-muted text-[11px]"
              >
                {g}%
              </text>
            </g>
          ))}
        {compact && (
          <line
            x1={pad.l}
            x2={W - pad.r}
            y1={y(100)}
            y2={y(100)}
            className="stroke-line"
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
        )}
        {hover !== null && (
          <line
            x1={x(hover)}
            x2={x(hover)}
            y1={pad.t}
            y2={height - pad.b}
            className="stroke-dim"
            vectorEffect="non-scaling-stroke"
          />
        )}
        {segments.map((d, i) => (
          <path
            key={i}
            d={d}
            fill="none"
            className="stroke-accent"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {!compact &&
          services.map(
            (s, i) =>
              i % labelEvery === 0 && (
                <text
                  key={s.serviceId}
                  x={x(i)}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-muted text-[11px]"
                >
                  {shortDate(s.startLocal)}
                </text>
              ),
          )}
        {services.map((s, i) => (
          <rect
            key={s.serviceId}
            x={x(i) - step / 2}
            y={0}
            width={step}
            height={height}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
            onTouchStart={() => setHover(i)}
          />
        ))}
      </svg>
      {/* Markers as HTML so they stay round when the SVG stretches. */}
      {values.map(
        (v, i) =>
          v !== null &&
          (hover === i || n <= 12) && (
            <span
              key={i}
              className={cx(
                'pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-accent',
                hover === i ? 'size-3' : 'size-2',
              )}
              style={{ left: `${(x(i) / W) * 100}%`, top: y(v) }}
              aria-hidden
            />
          ),
      )}
      {h && (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg border border-line bg-card px-3 py-2 text-xs whitespace-nowrap shadow-lg"
          style={{
            left: `${Math.min(85, Math.max(15, (x(hover!) / W) * 100))}%`,
            top: compact ? height : 0,
          }}
        >
          <div className="font-semibold">{h.name}</div>
          <div className="text-muted">
            {time.formatRange(h.startLocal, null)}
          </div>
          <div className="mt-0.5 font-semibold tabular-nums">
            {values[hover!] === null
              ? 'No checklist'
              : `${values[hover!]}% checked`}
          </div>
        </div>
      )}
    </div>
  )
}

/** Bars above (early) or below (late) a zero line. */
function LeadBars({ services }: { services: TrendService[] }) {
  const [hover, setHover] = useState<number | null>(null)
  const height = 160
  const vals = services.map((s) => s.setupFinishedBeforeStartMin)
  const max = Math.max(15, ...vals.map((v) => Math.abs(v ?? 0)))
  const hi = Math.max(0, ...vals.map((v) => v ?? 0)) > 0 ? max : 15
  const lo = Math.min(0, ...vals.map((v) => v ?? 0)) < 0 ? max : 0
  const pad = { l: 36, r: 12, t: 8, b: 24 }
  const plotH = height - pad.t - pad.b
  const y = (v: number) => pad.t + ((hi - v) / (hi + lo)) * plotH
  const n = services.length
  const slot = (W - pad.l - pad.r) / n
  const bw = Math.max(4, Math.min(40, slot - 6))
  const labelEvery = Math.max(1, Math.ceil(n / 8))
  const h = hover !== null ? services[hover] : null
  return (
    <div className="relative" onMouseLeave={() => setHover(null)}>
      <svg
        viewBox={`0 0 ${W} ${height}`}
        className="block w-full"
        style={{ height }}
        preserveAspectRatio="none"
        role="img"
        aria-label={`Setup finished: ${services
          .map(
            (s) =>
              `${shortDate(s.startLocal)} ${leadLabel(s.setupFinishedBeforeStartMin)}`,
          )
          .join(', ')}`}
      >
        <line
          x1={pad.l}
          x2={W - pad.r}
          y1={y(0)}
          y2={y(0)}
          className="stroke-dim"
          vectorEffect="non-scaling-stroke"
        />
        <text
          x={pad.l - 6}
          y={y(0) + 4}
          textAnchor="end"
          className="fill-muted text-[11px]"
        >
          start
        </text>
        {hi > 0 && (
          <text
            x={pad.l - 6}
            y={y(hi) + 8}
            textAnchor="end"
            className="fill-muted text-[11px]"
          >
            {hi}m
          </text>
        )}
        {services.map((s, i) => {
          const v = vals[i] ?? null
          const cxm = pad.l + slot * i + slot / 2
          return (
            <g key={s.serviceId}>
              {v !== null && v !== 0 && (
                <rect
                  x={cxm - bw / 2}
                  width={bw}
                  y={v > 0 ? y(v) : y(0)}
                  height={Math.abs(y(v) - y(0))}
                  rx={3}
                  className={cx(
                    v > 0 ? 'fill-accent' : 'fill-bad',
                    hover !== null && hover !== i && 'opacity-50',
                  )}
                />
              )}
              {i % labelEvery === 0 && (
                <text
                  x={cxm}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-muted text-[11px]"
                >
                  {shortDate(s.startLocal)}
                </text>
              )}
              <rect
                x={pad.l + slot * i}
                y={0}
                width={slot}
                height={height}
                fill="transparent"
                onMouseEnter={() => setHover(i)}
                onTouchStart={() => setHover(i)}
              />
            </g>
          )
        })}
      </svg>
      {h && (
        <div
          className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-lg border border-line bg-card px-3 py-2 text-xs whitespace-nowrap shadow-lg"
          style={{
            left: `${Math.min(85, Math.max(15, ((pad.l + slot * hover! + slot / 2) / W) * 100))}%`,
          }}
        >
          <div className="font-semibold">{h.name}</div>
          <div className="text-muted">
            {time.formatRange(h.startLocal, null)}
          </div>
          <div className="mt-0.5 font-semibold">
            {leadLabel(h.setupFinishedBeforeStartMin)}
          </div>
        </div>
      )}
    </div>
  )
}
