import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { time } from '@runbook/contract'
import { api, unwrap } from '../api/client'
import type {
  AttentionItem,
  DashboardLive,
  DashboardRole,
  Recap,
} from '../api/types'
import {
  Button,
  Card,
  Chip,
  Empty,
  ErrorBox,
  Icon,
  Loading,
  PageHeader,
  ProgressBar,
  TONE,
  type Tone,
} from '../components/ui'
import { qk } from '../lib/queries'

const STATUS: Record<DashboardRole['status'], { label: string; tone: Tone }> = {
  not_started: { label: 'No activity', tone: 'idle' },
  in_progress: { label: 'In progress', tone: 'info' },
  done: { label: 'Done', tone: 'ok' },
  attention: { label: 'Attention', tone: 'bad' },
}

function roleTone(r: DashboardRole): { label: string; tone: Tone } {
  if (r.status === 'attention')
    return {
      label: r.overdueRequired ? 'Overdue' : 'Not started',
      tone: r.overdueRequired ? 'bad' : 'warn',
    }
  return STATUS[r.status]
}

export function serviceEyebrow(
  s: NonNullable<DashboardLive['service']>,
): string {
  if (s.minutesUntilStart > 0)
    return `Live · starts ${time.formatRelativeMinutes(s.minutesUntilStart)}`
  if (s.minutesUntilEnd > 0)
    return `Live · in progress, ends ${time.formatRelativeMinutes(s.minutesUntilEnd)}`
  return `Live · ended ${time.formatRelativeMinutes(s.minutesUntilEnd)}`
}

export function DashboardPage() {
  const live = useQuery({
    queryKey: qk.dashboard,
    queryFn: () => unwrap(api.GET('/api/v1/dashboard/live')),
    refetchInterval: 30_000,
  })
  const recap = useQuery({
    queryKey: qk.recap(),
    queryFn: () =>
      unwrap(api.GET('/api/v1/dashboard/review', { params: { query: {} } })),
  })
  const close = useMutation({
    mutationFn: (id: string) =>
      unwrap(
        api.POST('/api/v1/services/{id}/close', { params: { path: { id } } }),
      ),
    onSuccess: () => live.refetch(),
  })

  if (live.isLoading) return <Loading />
  if (live.error) return <ErrorBox error={live.error} />
  const d = live.data!
  const s = d.service
  const firstRole = d.roles[0]

  return (
    <>
      <PageHeader
        live={!!s}
        eyebrow={s ? serviceEyebrow(s) : 'No service right now'}
        title={s ? s.name : 'Dashboard'}
        actions={
          s && (
            <>
              {firstRole && (
                <Link
                  to="/admin/preview/$roleId"
                  params={{ roleId: firstRole.roleId }}
                  className="inline-flex min-h-11 items-center rounded-[10px] border border-line bg-raised px-4 text-sm font-semibold hover:bg-hover"
                >
                  Preview kiosk
                </Link>
              )}
              <Button
                variant="primary"
                busy={close.isPending}
                onClick={() => {
                  if (
                    confirm(
                      `Close ${s.name}? Its checklists become read-only. You can reopen it later.`,
                    )
                  )
                    close.mutate(s.id)
                }}
              >
                Close service
              </Button>
            </>
          )
        }
      />
      {s ? (
        <section
          className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3.5"
          aria-label="Summary"
        >
          <Stat
            label="Overall"
            value={`${d.stats.overallPct}%`}
            note={`${d.stats.roleCount} roles`}
          />
          <Stat
            label="Roles done"
            value={`${d.stats.rolesDone} / ${d.stats.roleCount}`}
            note="All phases"
            color="text-ok"
          />
          <Stat
            label="Open reports"
            value={String(d.stats.openReports)}
            note={`${d.stats.reportsToday} new today`}
            color="text-warn"
          />
          <Stat
            label="Overdue items"
            value={String(d.stats.overdueRequired)}
            note="Required"
            color="text-bad"
          />
        </section>
      ) : (
        <Empty
          title="No service in the current window"
          action={
            <Link
              to="/admin/services"
              className="text-sm font-semibold text-accent-2 underline"
            >
              Schedule a service
            </Link>
          }
        >
          Runbook shows a service here from {12} hours before it starts until a
          few hours after it ends.
        </Empty>
      )}

      <div className="flex flex-wrap items-start gap-6">
        <section className="min-w-0 flex-[2_1_460px]">
          {s && (
            <>
              <h2 className="mb-3 text-base font-semibold">Roles</h2>
              {d.roles.length === 0 ? (
                <Empty
                  title="No roles with a published checklist yet"
                  action={
                    <Link
                      to="/admin/roles"
                      className="text-sm font-semibold text-accent-2 underline"
                    >
                      Build a checklist
                    </Link>
                  }
                />
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3.5">
                  {d.roles.map((r) => {
                    const st = roleTone(r)
                    return (
                      <Link
                        key={r.roleId}
                        to="/admin/preview/$roleId"
                        params={{ roleId: r.roleId }}
                        className="block"
                      >
                        <Card className="flex h-full flex-col gap-3 p-4 hover:border-dim">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2 text-[15px] font-semibold">
                              <span
                                className="size-2.5 flex-none rounded-full"
                                style={{ background: r.color }}
                              />
                              <span className="truncate">{r.name}</span>
                            </div>
                            <Chip tone={st.tone}>{st.label}</Chip>
                          </div>
                          <div className="flex items-baseline justify-between">
                            <span className="text-[26px] font-bold">
                              {r.pct}%
                            </span>
                            <span className="text-[13px] text-muted">
                              {r.phaseLabel}
                            </span>
                          </div>
                          <ProgressBar pct={r.pct} tone={st.tone} />
                          <div className="text-xs text-muted">
                            {r.note}
                            {r.openReports > 0 &&
                              ` · ${r.openReports} report${r.openReports > 1 ? 's' : ''}`}
                          </div>
                        </Card>
                      </Link>
                    )
                  })}
                </div>
              )}
            </>
          )}
        </section>
        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-6">
          <Card className="p-[18px]">
            <h2 className="mb-3 text-base font-semibold">Attention</h2>
            {d.attention.length === 0 ? (
              <div className="text-sm text-muted">
                Nothing needs you right now.
              </div>
            ) : (
              <ul className="flex flex-col gap-2.5">
                {d.attention.map((a, i) => {
                  const tone: Tone =
                    a.severity === 'high'
                      ? 'bad'
                      : a.severity === 'medium'
                        ? 'warn'
                        : 'info'
                  const body = (
                    <>
                      <span
                        className={`mt-1.5 size-2 flex-none rounded-full ${TONE[tone].dot}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold">
                          {a.title}
                        </span>
                        <span className="mt-0.5 block text-[13px] text-muted">
                          {a.detail}
                        </span>
                      </span>
                    </>
                  )
                  const cls =
                    'flex min-h-11 items-start gap-3 rounded-[10px] bg-raised p-3 hover:bg-hover'
                  if (a.kind === 'help' && a.helpId)
                    return (
                      <li key={a.helpId}>
                        <HelpAttention
                          item={a}
                          onChanged={() => void live.refetch()}
                        />
                      </li>
                    )
                  return (
                    <li key={i}>
                      {a.reportId ? (
                        <Link
                          to="/admin/reports"
                          search={{ id: a.reportId }}
                          className={cls}
                        >
                          {body}
                        </Link>
                      ) : a.roleId ? (
                        <Link
                          to="/admin/preview/$roleId"
                          params={{ roleId: a.roleId }}
                          className={cls}
                        >
                          {body}
                        </Link>
                      ) : (
                        <div className={cls}>{body}</div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </Card>
          <RecapCard recap={recap.data} />
        </div>
      </div>
    </>
  )
}

function Stat({
  label,
  value,
  note,
  color = 'text-strong',
}: {
  label: string
  value: string
  note: string
  color?: string
}) {
  return (
    <Card className="px-[18px] py-4">
      <div className="text-[13px] text-muted">{label}</div>
      <div className={`mt-1.5 text-[30px] font-bold ${color}`}>{value}</div>
      <div className="mt-0.5 text-xs text-muted">{note}</div>
    </Card>
  )
}

/** "Setup 28 min before start · Service — · Shutdown 5 min after end" */
export function phaseTimes(m: Recap['roles'][number]['phaseFinishedMinutes']) {
  const one = (label: string, v: number | null, anchor: string) =>
    v === null
      ? `${label} not finished`
      : v === 0
        ? `${label} at ${anchor}`
        : `${label} ${Math.abs(v)} min ${v > 0 ? 'before' : 'after'} ${anchor}`
  return [
    one('Setup', m.setup, 'start'),
    one('Service', m.service, 'start'),
    one('Shutdown', m.shutdown, 'end'),
  ].join(' · ')
}

export function RecapCard({ recap }: { recap: Recap | undefined }) {
  if (!recap) return null
  const s = recap.service
  const setup = recap.setupFinishedBeforeStartMin
  const rows: [string, string][] = s
    ? [
        ['Average completion', `${recap.averagePct}%`],
        [
          'Setup finished',
          setup === null
            ? 'Not finished'
            : setup >= 0
              ? `${setup} min before start`
              : `${-setup} min after start`,
        ],
        [
          'Most skipped item',
          recap.mostSkipped[0]
            ? `${recap.mostSkipped[0].roleName}: ${recap.mostSkipped[0].title}`
            : 'None',
        ],
        [
          'Reports raised',
          `${recap.reportsRaised} (${recap.reportsResolved} resolved)`,
        ],
      ]
    : []
  return (
    <Card className="p-[18px]">
      <h2 className="mb-1 text-base font-semibold">Recap</h2>
      {s ? (
        <>
          <div className="mb-3 text-[13px] text-muted">
            Previous: {time.formatDay(s.startLocal)} · {recap.sameDayServices}{' '}
            service{recap.sameDayServices === 1 ? '' : 's'}
          </div>
          <dl className="flex flex-col gap-2.5">
            {rows.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 text-sm">
                <dt className="shrink-0 text-soft">{k}</dt>
                <dd className="text-right font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
          {recap.roles.length > 0 && (
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-muted">By role</summary>
              <ul className="mt-2 flex flex-col gap-1.5">
                {recap.roles.map((r) => (
                  <li key={r.roleId} className="flex flex-col gap-0.5">
                    <div className="flex justify-between">
                      <span className="text-soft">{r.name}</span>
                      <span>
                        {r.pct}% · {r.skipped} skipped
                        {r.reports ? ` · ${r.reports} reports` : ''}
                      </span>
                    </div>
                    <div className="text-xs text-muted">
                      {phaseTimes(r.phaseFinishedMinutes)}
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      ) : (
        <div className="text-sm text-muted">
          After your first service closes, a recap shows here.
        </div>
      )}
    </Card>
  )
}

/** A volunteer asked for help: say you're on the way, then mark it done. */
function HelpAttention({
  item,
  onChanged,
}: {
  item: AttentionItem
  onChanged: () => void
}) {
  const act = useMutation({
    mutationFn: (kind: 'acknowledge' | 'resolve') =>
      unwrap(
        kind === 'acknowledge'
          ? api.POST('/api/v1/help/{id}/acknowledge', {
              params: { path: { id: item.helpId! } },
            })
          : api.POST('/api/v1/help/{id}/resolve', {
              params: { path: { id: item.helpId! } },
            }),
      ),
    onSuccess: onChanged,
  })
  return (
    <div
      className="flex flex-col gap-2.5 rounded-[10px] border border-bad-line bg-bad-bg p-3"
      aria-label={item.title}
    >
      <div className="flex items-start gap-3">
        <Icon name="help" size={20} className="mt-0.5 flex-none text-bad" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-bad">
            {item.title}
          </span>
          {item.detail && (
            <span className="mt-0.5 block text-[13px] text-soft">
              {item.detail}
            </span>
          )}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        {!item.acknowledged && (
          <Button
            size="sm"
            variant="primary"
            busy={act.isPending && act.variables === 'acknowledge'}
            onClick={() => act.mutate('acknowledge')}
          >
            I’m on my way
          </Button>
        )}
        <Button
          size="sm"
          busy={act.isPending && act.variables === 'resolve'}
          onClick={() => act.mutate('resolve')}
        >
          Mark handled
        </Button>
        {item.roleId && (
          <Link
            to="/admin/preview/$roleId"
            params={{ roleId: item.roleId }}
            className="inline-flex min-h-9 items-center rounded-[10px] px-3 text-[13px] font-semibold text-soft hover:bg-hover"
          >
            See checklist
          </Link>
        )}
      </div>
      {act.error && (
        <div className="text-[13px] text-bad">
          {(act.error as Error).message}
        </div>
      )}
    </div>
  )
}
