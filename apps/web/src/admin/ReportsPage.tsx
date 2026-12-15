import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { time } from '@runbook/contract'
import { api, unwrap } from '../api/client'
import type { Report } from '../api/types'
import {
  Button,
  Card,
  Checkbox,
  Chip,
  cx,
  Empty,
  ErrorBox,
  Field,
  Loading,
  PageHeader,
  Tabs,
  Textarea,
  useToast,
  type Tone,
} from '../components/ui'
import { qk } from '../lib/queries'

const STATUS: Record<Report['status'], { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'bad' },
  acknowledged: { label: 'Acknowledged', tone: 'warn' },
  resolved: { label: 'Resolved', tone: 'ok' },
}

export function formatWhen(iso: string): string {
  const d = new Date(iso)
  const today = new Date()
  const clock = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (d.toDateString() === today.toDateString()) return `Today ${clock}`
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} · ${clock}`
}

export function ReportsPage() {
  const search = useSearch({ strict: false }) as { id?: string }
  const navigate = useNavigate()
  const [filter, setFilter] = useState<'active' | 'resolved'>('active')
  const reports = useQuery({
    queryKey: qk.reports(filter),
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/reports', { params: { query: { status: filter } } }),
      ),
  })
  const list = useMemo(() => reports.data?.reports ?? [], [reports.data])
  const selected = list.find((r) => r.id === search.id) ?? list[0]

  useEffect(() => {
    // Deep links to a resolved report switch the filter.
    if (
      search.id &&
      reports.data &&
      !list.some((r) => r.id === search.id) &&
      filter === 'active'
    )
      setFilter('resolved')
  }, [search.id, reports.data, list, filter])

  return (
    <>
      <PageHeader
        eyebrow="Reports from volunteers"
        title="Reports"
        actions={
          <Tabs
            label="Filter"
            value={filter}
            onChange={(f) => {
              setFilter(f)
              void navigate({ to: '/admin/reports', search: {} })
            }}
            options={[
              {
                value: 'active',
                label: 'Needs action',
                count: reports.data?.counts.active,
              },
              {
                value: 'resolved',
                label: 'Resolved',
                count: reports.data?.counts.resolved,
              },
            ]}
          />
        }
      />
      {reports.isLoading ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty
          title={
            filter === 'active'
              ? 'No reports need action'
              : 'No resolved reports yet'
          }
        >
          Volunteers can report a problem from any checklist item.
        </Empty>
      ) : (
        <div className="flex flex-wrap items-start gap-6">
          <section
            className="flex min-w-0 flex-[1_1_360px] flex-col gap-2.5"
            aria-label="Report list"
          >
            {list.map((r) => {
              const on = r.id === selected?.id
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    void navigate({
                      to: '/admin/reports',
                      search: { id: r.id },
                    })
                    // On a phone the detail sits below the list: bring it into view.
                    if (window.matchMedia('(max-width: 899px)').matches)
                      requestAnimationFrame(() =>
                        document
                          .getElementById('report-detail')
                          ?.scrollIntoView({ behavior: 'smooth' }),
                      )
                  }}
                  className={cx(
                    'flex flex-col gap-1.5 rounded-[14px] border p-4 text-left',
                    on
                      ? 'border-accent bg-active'
                      : 'border-line bg-card hover:bg-raised',
                  )}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="text-sm font-semibold">
                      {r.roleName} · {r.itemTitle}
                    </span>
                    <Chip tone={STATUS[r.status].tone}>
                      {STATUS[r.status].label}
                    </Chip>
                  </span>
                  <span className="line-clamp-2 text-sm text-soft">
                    {r.text ?? 'Photo only'}
                  </span>
                  <span className="text-xs text-muted">
                    {formatWhen(r.createdAt)}
                    {r.photoFileIds.length > 0 && ' · photo'}
                  </span>
                </button>
              )
            })}
          </section>
          {selected && (
            <div
              id="report-detail"
              className="min-w-0 flex-[1_1_360px] scroll-mt-20"
            >
              <ReportDetail key={selected.id} report={selected} />
            </div>
          )}
        </div>
      )}
    </>
  )
}

function ReportDetail({ report }: { report: Report }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [resolution, setResolution] = useState(report.resolution ?? '')
  const [saveAsTip, setSaveAsTip] = useState(true)
  const [tipText, setTipText] = useState('')
  const done = (msg: string) => {
    toast(msg)
    void qc.invalidateQueries({ queryKey: ['reports'] })
    void qc.invalidateQueries({ queryKey: qk.dashboard })
    void qc.invalidateQueries({ queryKey: ['tips'] })
  }
  const ack = useMutation({
    mutationFn: (status: 'open' | 'acknowledged') =>
      unwrap(
        api.PATCH('/api/v1/reports/{id}', {
          params: { path: { id: report.id } },
          body: { status },
        }),
      ),
    onSuccess: (_d, s) =>
      done(s === 'acknowledged' ? 'Acknowledged' : 'Reopened'),
  })
  const resolve = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/api/v1/reports/{id}/resolve', {
          params: { path: { id: report.id } },
          body: {
            resolution: resolution.trim() || undefined,
            saveAsTip,
            tipText: tipText.trim() || undefined,
          },
        }),
      ),
    onSuccess: (r) =>
      done(r.tipId ? 'Resolved and saved as a Tip' : 'Resolved'),
  })
  const resolved = report.status === 'resolved'
  return (
    <Card className="flex min-w-0 flex-[1_1_380px] flex-col gap-4 p-5">
      <div>
        <div className="text-[13px] text-muted">
          {report.roleName} · {report.serviceName} (
          {time.formatDay(report.serviceStartLocal)})
        </div>
        <h2 className="mt-1 text-xl font-bold">{report.itemTitle}</h2>
      </div>
      {report.text && (
        <p className="text-[15px] leading-relaxed">{report.text}</p>
      )}
      {report.photoFileIds.map((id) => (
        <a
          key={id}
          href={`/api/v1/files/${id}`}
          target="_blank"
          rel="noreferrer"
        >
          <img
            src={`/api/v1/files/${id}`}
            alt="Photo from volunteer"
            className="max-h-80 w-full rounded-[12px] border border-line object-contain"
          />
        </a>
      ))}
      <div className="rounded-[12px] bg-raised p-3.5">
        <div className="text-xs text-muted">Item on checklist</div>
        <div className="font-semibold">{report.itemTitle}</div>
        {report.itemDetails && (
          <div className="mt-0.5 text-sm text-soft">{report.itemDetails}</div>
        )}
      </div>
      {resolved ? (
        <div className="flex flex-col gap-2 text-sm">
          <div>
            <span className="text-muted">Resolution: </span>
            {report.resolution ?? 'None given'}
          </div>
          {report.tipId && <Chip tone="warn">Saved as a Tip</Chip>}
        </div>
      ) : (
        <>
          <Field label="Resolution note" htmlFor="resolution">
            <Textarea
              id="resolution"
              rows={3}
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
              placeholder="What did you do about it?"
            />
          </Field>
          <Checkbox
            checked={saveAsTip}
            onChange={setSaveAsTip}
            label="Save as a Tip on this item"
          />
          {saveAsTip && (
            <Field
              label="Tip text (optional)"
              htmlFor="tiptext"
              hint="Shown beside this item from now on. Uses the resolution note if blank."
            >
              <Textarea
                id="tiptext"
                rows={2}
                value={tipText}
                onChange={(e) => setTipText(e.target.value)}
              />
            </Field>
          )}
          <ErrorBox error={ack.error ?? resolve.error} />
          <div className="flex flex-wrap gap-2.5">
            {report.status === 'open' ? (
              <Button
                busy={ack.isPending}
                onClick={() => ack.mutate('acknowledged')}
              >
                Acknowledge
              </Button>
            ) : (
              <Button busy={ack.isPending} onClick={() => ack.mutate('open')}>
                Mark open
              </Button>
            )}
            <Button
              variant="primary"
              busy={resolve.isPending}
              disabled={saveAsTip && !resolution.trim() && !tipText.trim()}
              onClick={() => resolve.mutate()}
            >
              Resolve
            </Button>
          </div>
        </>
      )}
    </Card>
  )
}
