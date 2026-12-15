import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { time } from '@runbook/contract'
import { api, unwrap } from '../api/client'
import type { ScheduleRule, Service } from '../api/types'
import {
  Button,
  Card,
  Chip,
  Empty,
  ErrorBox,
  Field,
  Icon,
  Input,
  Loading,
  Modal,
  PageHeader,
  Select,
  Tabs,
  useToast,
  type Tone,
} from '../components/ui'
import { qk, useSettings } from '../lib/queries'
import { RecapCard } from './DashboardPage'
import { StepsDialog } from './ServiceSteps'

const STATUS_TONE: Record<Service['status'], Tone> = {
  live: 'ok',
  upcoming: 'info',
  closed: 'idle',
}

const serviceSchema = z
  .object({
    name: z.string().min(1, 'Enter a name'),
    startLocal: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Pick a date and time'),
    endLocal: z.string().optional(),
  })
  .refine((v) => !v.endLocal || v.endLocal > v.startLocal, {
    path: ['endLocal'],
    message: 'End must be after start',
  })

export function ServicesPage() {
  const [recapFor, setRecapFor] = useState<Service | null>(null)
  const [stepsFor, setStepsFor] = useState<Service | null>(null)
  const qc = useQueryClient()
  const toast = useToast()
  const settings = useSettings()
  const [scope, setScope] = useState<'upcoming' | 'past'>('upcoming')
  const [editing, setEditing] = useState<Service | 'new' | null>(null)
  const [ruleOpen, setRuleOpen] = useState(false)
  const services = useQuery({
    queryKey: [...qk.services, scope],
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/services', {
          params: { query: { scope, limit: 100 } },
        }),
      ),
  })
  const rules = useQuery({
    queryKey: qk.rules,
    queryFn: () => unwrap(api.GET('/api/v1/schedule-rules')),
  })
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk.services })
    void qc.invalidateQueries({ queryKey: qk.rules })
    void qc.invalidateQueries({ queryKey: qk.dashboard })
  }
  const action = useMutation({
    mutationFn: async ({
      id,
      kind,
    }: {
      id: string
      kind: 'close' | 'reopen' | 'delete'
    }) => {
      if (kind === 'delete')
        return unwrap(
          api.DELETE('/api/v1/services/{id}', { params: { path: { id } } }),
        )
      return unwrap(
        api.POST(
          kind === 'close'
            ? '/api/v1/services/{id}/close'
            : '/api/v1/services/{id}/reopen',
          { params: { path: { id } } },
        ),
      )
    },
    onSuccess: (_d, v) => {
      toast(
        v.kind === 'reopen'
          ? `Reopened for ${settings.data?.reopenWindowHours ?? 6} hours`
          : v.kind === 'close'
            ? 'Service closed'
            : 'Service deleted',
      )
      refresh()
    },
    onError: (e) => toast((e as Error).message, 'bad'),
  })
  const deleteRule = useMutation({
    mutationFn: (id: string) =>
      unwrap(
        api.DELETE('/api/v1/schedule-rules/{id}', { params: { path: { id } } }),
      ),
    onSuccess: refresh,
  })

  return (
    <>
      <PageHeader
        eyebrow="Times are local to the church and never converted"
        title="Services"
        actions={
          <Button variant="primary" onClick={() => setEditing('new')}>
            New one-off service
          </Button>
        }
      />
      <div className="flex flex-wrap items-start gap-6">
        <section className="flex min-w-0 flex-[2_1_480px] flex-col gap-3">
          <Tabs
            label="Which services"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'upcoming', label: 'Upcoming and live' },
              { value: 'past', label: 'Closed' },
            ]}
          />
          {services.isLoading ? (
            <Loading />
          ) : services.data?.services.length === 0 ? (
            <Empty
              title={
                scope === 'upcoming'
                  ? 'No upcoming services'
                  : 'No closed services yet'
              }
            >
              {scope === 'upcoming' &&
                'Add a recurring rule (like every Sunday at 9:00) or a one-off service.'}
            </Empty>
          ) : (
            services.data?.services.map((s) => (
              <Card
                key={s.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4"
              >
                <div className="min-w-0 flex-[1_1_14rem]">
                  <div className="font-semibold">{s.name}</div>
                  <div className="text-sm text-soft">
                    {time.formatRange(s.startLocal, s.endLocal)}
                    {!s.scheduleRuleId && ' (one-off)'}
                  </div>
                  <div className="font-mono text-xs text-dim">
                    {s.startLocal}
                  </div>
                  {s.extraSteps.length > 0 && (
                    <div className="mt-1 text-xs text-accent-2">
                      + {s.extraSteps.length} extra step
                      {s.extraSteps.length === 1 ? '' : 's'} for this service
                    </div>
                  )}
                </div>
                <Chip tone={STATUS_TONE[s.status]}>
                  {s.status === 'live'
                    ? s.reopenUntil
                      ? 'Reopened'
                      : 'Live'
                    : s.status === 'upcoming'
                      ? 'Upcoming'
                      : 'Closed'}
                </Chip>
                {s.status === 'live' && (
                  <Link
                    to="/admin"
                    className="inline-flex min-h-9 items-center rounded-[10px] border border-line bg-raised px-3 text-[13px] font-semibold hover:bg-hover"
                  >
                    Open dashboard
                  </Link>
                )}
                {s.status !== 'closed' && (
                  <Button size="sm" onClick={() => setStepsFor(s)}>
                    <Icon name="plus" size={14} /> Steps
                  </Button>
                )}
                {s.status !== 'closed' && (
                  <Button size="sm" onClick={() => setEditing(s)}>
                    Edit
                  </Button>
                )}
                {s.status === 'live' && (
                  <Button
                    size="sm"
                    onClick={() =>
                      confirm(`Close ${s.name}?`) &&
                      action.mutate({ id: s.id, kind: 'close' })
                    }
                  >
                    Close
                  </Button>
                )}
                {s.status === 'closed' && (
                  <Button size="sm" onClick={() => setRecapFor(s)}>
                    Recap
                  </Button>
                )}
                {s.status === 'closed' && (
                  <Button
                    size="sm"
                    onClick={() => action.mutate({ id: s.id, kind: 'reopen' })}
                  >
                    Reopen
                  </Button>
                )}
              </Card>
            ))
          )}
        </section>
        <section className="flex min-w-0 flex-[1_1_300px] flex-col gap-4">
          <Card className="flex flex-col gap-3 p-[18px]">
            <h2 className="text-base font-semibold">Recurring schedule</h2>
            {rules.data?.length === 0 && (
              <div className="text-sm text-muted">No rules yet.</div>
            )}
            {rules.data?.map((r) => (
              <RuleRow
                key={r.id}
                rule={r}
                onDelete={() =>
                  confirm(
                    `Delete "${r.name}"? Upcoming services it created with no activity are removed.`,
                  ) && deleteRule.mutate(r.id)
                }
              />
            ))}
            <Button onClick={() => setRuleOpen(true)}>
              <Icon name="plus" size={16} /> Add rule
            </Button>
          </Card>
          <div className="rounded-[14px] border border-line bg-raised p-[18px] text-sm leading-relaxed text-soft">
            <div className="mb-1 font-semibold text-ink">How times work</div>
            Services keep the time you type, like 9:00 AM, on any device. The
            church timezone ({settings.data?.timezone ?? '…'}, set in Settings)
            is only used to know what time it is now.
          </div>
        </section>
      </div>
      {editing && (
        <ServiceDialog
          service={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      )}
      {ruleOpen && (
        <RuleDialog
          onClose={() => setRuleOpen(false)}
          onSaved={refresh}
          defaultDays={settings.data?.createAheadDays ?? 14}
          defaultLength={settings.data?.defaultServiceLengthMin ?? 75}
        />
      )}
      {recapFor && (
        <RecapDialog service={recapFor} onClose={() => setRecapFor(null)} />
      )}
      {stepsFor && (
        <StepsDialog service={stepsFor} onClose={() => setStepsFor(null)} />
      )}
    </>
  )
}

function RuleRow({
  rule,
  onDelete,
}: {
  rule: ScheduleRule
  onDelete: () => void
}) {
  return (
    <div className="flex items-start gap-3 rounded-[10px] bg-raised p-3">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">{rule.name}</div>
        <div className="text-[13px] text-muted">
          Every {time.weekdayName(rule.weekday)}{' '}
          {time.formatClock(rule.startTime)}
          {rule.durationMin ? ` · ${rule.durationMin} min` : ''} · create{' '}
          {rule.daysAhead} days ahead
        </div>
      </div>
      <button
        type="button"
        onClick={onDelete}
        className="-m-1.5 flex size-11 flex-none items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-bad"
        aria-label={`Delete ${rule.name}`}
      >
        <Icon name="trash" size={18} />
      </button>
    </div>
  )
}

function ServiceDialog({
  service,
  onClose,
  onSaved,
}: {
  service: Service | null
  onClose: () => void
  onSaved: () => void
}) {
  const toast = useToast()
  const form = useForm<z.infer<typeof serviceSchema>>({
    resolver: zodResolver(serviceSchema),
    defaultValues: service
      ? {
          name: service.name,
          startLocal: service.startLocal,
          endLocal: service.endLocal ?? '',
        }
      : { name: '' },
  })
  const save = useMutation({
    mutationFn: (v: z.infer<typeof serviceSchema>) => {
      const body = {
        name: v.name,
        startLocal: v.startLocal,
        endLocal: v.endLocal || null,
      }
      return service
        ? unwrap(
            api.PATCH('/api/v1/services/{id}', {
              params: { path: { id: service.id } },
              body,
            }),
          )
        : unwrap(api.POST('/api/v1/services', { body }))
    },
    onSuccess: () => {
      toast(service ? 'Service saved' : 'Service created')
      onSaved()
      onClose()
    },
  })
  const remove = useMutation({
    mutationFn: () =>
      unwrap(
        api.DELETE('/api/v1/services/{id}', {
          params: { path: { id: service!.id } },
        }),
      ),
    onSuccess: () => {
      onSaved()
      onClose()
    },
  })
  const e = form.formState.errors
  return (
    <Modal
      open
      onClose={onClose}
      title={service ? 'Edit service' : 'New one-off service'}
    >
      <form
        id="svc"
        className="flex flex-col gap-4"
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
        noValidate
      >
        <Field label="Name" htmlFor="sname" error={e.name?.message}>
          <Input
            id="sname"
            placeholder="Christmas Eve 5:00 PM"
            {...form.register('name')}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Starts" htmlFor="sstart" error={e.startLocal?.message}>
            <Input
              id="sstart"
              type="datetime-local"
              {...form.register('startLocal')}
            />
          </Field>
          <Field
            label="Ends (optional)"
            htmlFor="send"
            error={e.endLocal?.message}
            hint="Default service length if blank"
          >
            <Input
              id="send"
              type="datetime-local"
              {...form.register('endLocal')}
            />
          </Field>
        </div>
        <ErrorBox error={save.error ?? remove.error} />
      </form>
      <div className="flex flex-wrap justify-between gap-2.5">
        {service ? (
          <Button
            variant="danger"
            busy={remove.isPending}
            onClick={() => confirm('Delete this service?') && remove.mutate()}
          >
            Delete
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2.5">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            type="submit"
            form="svc"
            busy={save.isPending}
          >
            Save
          </Button>
        </div>
      </div>
    </Modal>
  )
}

const ruleSchema = z.object({
  name: z.string().min(1, 'Enter a name'),
  weekday: z.coerce.number().int().min(0).max(6),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Pick a time'),
  durationMin: z.coerce.number().int().min(5).max(1440),
  daysAhead: z.coerce.number().int().min(1).max(90),
})

function RuleDialog({
  onClose,
  onSaved,
  defaultDays,
  defaultLength,
}: {
  onClose: () => void
  onSaved: () => void
  defaultDays: number
  defaultLength: number
}) {
  const form = useForm<
    z.input<typeof ruleSchema>,
    unknown,
    z.output<typeof ruleSchema>
  >({
    resolver: zodResolver(ruleSchema),
    defaultValues: {
      name: 'Sunday 9:00 AM',
      weekday: 0,
      startTime: '09:00',
      durationMin: defaultLength,
      daysAhead: defaultDays,
    },
  })
  const save = useMutation({
    mutationFn: (v: z.output<typeof ruleSchema>) =>
      unwrap(api.POST('/api/v1/schedule-rules', { body: v })),
    onSuccess: () => {
      onSaved()
      onClose()
    },
  })
  const e = form.formState.errors
  return (
    <Modal
      open
      onClose={onClose}
      title="Add a recurring rule"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            type="submit"
            form="rule"
            busy={save.isPending}
          >
            Add rule
          </Button>
        </>
      }
    >
      <form
        id="rule"
        className="flex flex-col gap-4"
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
        noValidate
      >
        <Field
          label="Name"
          htmlFor="rname"
          error={e.name?.message}
          hint="Each service it creates gets this name"
        >
          <Input id="rname" {...form.register('name')} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Every" htmlFor="rday">
            <Select id="rday" {...form.register('weekday')}>
              {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                <option key={d} value={d}>
                  {time.weekdayName(d)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="At" htmlFor="rtime" error={e.startTime?.message}>
            <Input id="rtime" type="time" {...form.register('startTime')} />
          </Field>
          <Field
            label="Length (min)"
            htmlFor="rlen"
            error={e.durationMin?.message}
          >
            <Input
              id="rlen"
              type="number"
              inputMode="numeric"
              {...form.register('durationMin')}
            />
          </Field>
          <Field
            label="Create ahead (days)"
            htmlFor="rahead"
            error={e.daysAhead?.message}
          >
            <Input
              id="rahead"
              type="number"
              inputMode="numeric"
              {...form.register('daysAhead')}
            />
          </Field>
        </div>
        <ErrorBox error={save.error} />
      </form>
    </Modal>
  )
}

/** Recap for one past service, with per-role runs that can be reopened one at a time. */
function RecapDialog({
  service,
  onClose,
}: {
  service: Service
  onClose: () => void
}) {
  const qc = useQueryClient()
  const toast = useToast()
  const settings = useSettings()
  const recap = useQuery({
    queryKey: qk.recap(service.id),
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/dashboard/review', {
          params: { query: { serviceId: service.id } },
        }),
      ),
  })
  const reopen = useMutation({
    mutationFn: (runId: string) =>
      unwrap(
        api.POST('/api/v1/runs/{id}/reopen', {
          params: { path: { id: runId } },
        }),
      ),
    onSuccess: () => {
      toast(`Run reopened for ${settings.data?.reopenWindowHours ?? 6} hours`)
      void qc.invalidateQueries({ queryKey: ['recap'] })
      void qc.invalidateQueries({ queryKey: qk.services })
      void qc.invalidateQueries({ queryKey: qk.dashboard })
    },
    onError: (e) => toast((e as Error).message, 'bad'),
  })
  const runs = recap.data?.runs.filter((r) => r.serviceId === service.id) ?? []
  return (
    <Modal open wide onClose={onClose} title={`${service.name} recap`}>
      {recap.isLoading ? (
        <Loading />
      ) : (
        <>
          <RecapCard recap={recap.data} />
          <section className="flex flex-col gap-2" aria-label="Runs">
            <h3 className="text-sm font-semibold text-soft">Runs</h3>
            {runs.length === 0 && (
              <div className="text-sm text-muted">
                No runs for this service.
              </div>
            )}
            {runs.map((r) => (
              <div
                key={r.runId}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-raised px-4 py-2.5"
              >
                <span className="flex-1 font-semibold">{r.roleName}</span>
                <span className="text-sm text-soft">{r.pct}%</span>
                <Chip tone={r.closed ? 'idle' : 'ok'}>
                  {r.closed ? 'Closed' : 'Open'}
                </Chip>
                {r.closed && (
                  <Button
                    size="sm"
                    busy={reopen.isPending && reopen.variables === r.runId}
                    onClick={() => reopen.mutate(r.runId)}
                  >
                    Reopen run
                  </Button>
                )}
              </div>
            ))}
          </section>
        </>
      )}
    </Modal>
  )
}
