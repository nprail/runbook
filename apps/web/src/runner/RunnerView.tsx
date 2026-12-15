import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { time, PHASES } from '@runbook/contract'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  rawFetch,
  runnerClient,
  unwrap,
  type RunnerCredential,
} from '../api/client'
import { useEventStream } from '../api/sse'
import type { Phase, RunnerCurrent, RunnerItem, Training } from '../api/types'
import { TrainingViewer } from '../admin/TrainingPage'
import { HelpBar, HelpSheet } from './Help'
import {
  Button,
  Chip,
  cx,
  Empty,
  ErrorBox,
  Icon,
  Loading,
  Modal,
  ProgressRing,
  Tabs,
  Textarea,
  useToast,
  type Tone,
} from '../components/ui'

export const PHASE_LABEL: Record<Phase, string> = {
  setup: 'Setup',
  service: 'Service',
  shutdown: 'Shutdown',
}

/** Chip text and tone for an item's deadline (server computes the minutes). */
export function dueLabel(
  item: Pick<
    RunnerItem,
    'dueState' | 'minutesUntilDue' | 'dueOffsetMin' | 'phase'
  >,
  done: boolean,
): { text: string; tone: Tone } {
  if (done) return { text: 'Done', tone: 'ok' }
  const m = item.minutesUntilDue
  switch (item.dueState) {
    case 'overdue':
      return { text: `Overdue ${Math.abs(m ?? 0)} min`, tone: 'bad' }
    case 'soon':
      return { text: m === 0 ? 'Due now' : `Due in ${m} min`, tone: 'warn' }
    case 'upcoming':
      return {
        text:
          m !== null && m < 120
            ? `Due in ${m} min`
            : time.formatOffset(item.dueOffsetMin, item.phase),
        tone: 'idle',
      }
    default:
      return {
        text: item.phase === 'shutdown' ? 'After service' : 'No deadline',
        tone: 'idle',
      }
  }
}

/** "Sunday 9:00 AM · starts in 38 min"; adds the day and time when the name doesn't already say them. */
export function serviceLine(
  s: Pick<
    NonNullable<RunnerCurrent['service']>,
    'name' | 'startLocal' | 'status' | 'minutesUntilStart' | 'minutesUntilEnd'
  >,
): string {
  const clock = time.formatClock(s.startLocal)
  const label = s.name.includes(clock)
    ? s.name
    : `${s.name} · ${time.formatDay(s.startLocal)} ${clock}`
  if (s.status === 'closed') return `${label} · closed`
  if (s.minutesUntilStart > 0)
    return `${label} · starts ${time.formatRelativeMinutes(s.minutesUntilStart)}`
  if (s.minutesUntilEnd > 0) return `${label} · in progress`
  return `${label} · ended ${time.formatRelativeMinutes(s.minutesUntilEnd)}`
}

/** First phase that still has unchecked items, so the view opens where the work is. */
export function pickPhase(data: RunnerCurrent): Phase {
  const done = (id: string) => !!data.run?.items[id]?.done
  return (
    PHASES.find((p) =>
      data.items.some((i) => i.phase === p && !done(i.itemId)),
    ) ?? 'setup'
  )
}

/** A run's items for one phase are all checked. */
export function phaseComplete(data: RunnerCurrent, phase: Phase): boolean {
  const list = data.items.filter((i) => i.phase === phase)
  return list.length > 0 && list.every((i) => !!data.run?.items[i.itemId]?.done)
}

type View = Phase | 'training'

export function credKey(cred: RunnerCredential) {
  return cred.kind === 'link'
    ? `link:${cred.slug}`
    : cred.kind === 'device'
      ? `device:${cred.token.slice(0, 12)}`
      : 'admin'
}

export function RunnerView({
  cred,
  roleId,
  layout,
  header,
  onActivity,
}: {
  cred: RunnerCredential
  roleId: string
  layout: 'station' | 'phone'
  /** Extra header content (station name, role switcher, preview banner). */
  header?: ReactNode
  onActivity?: () => void
}) {
  const client = useMemo(() => runnerClient(cred), [cred])
  const qc = useQueryClient()
  const toast = useToast()
  const key = useMemo(
    () => ['runner', credKey(cred), roleId] as const,
    [cred, roleId],
  )
  const current = useQuery({
    queryKey: key,
    queryFn: () =>
      unwrap(
        client.GET('/api/v1/runner/current', { params: { query: { roleId } } }),
      ),
    refetchInterval: 30_000,
  })
  const conn = useEventStream(
    '/api/v1/runner/events',
    cred,
    (e) => {
      if ('roleId' in e && e.roleId !== roleId) return
      if (e.type === 'station.changed')
        void qc.invalidateQueries({ queryKey: ['station'] })
      void qc.invalidateQueries({ queryKey: key })
    },
    () => void qc.invalidateQueries({ queryKey: key }),
  )

  const [phase, setPhase] = useState<View | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [reporting, setReporting] = useState<RunnerItem | null>(null)
  const [helpFor, setHelpFor] = useState<RunnerItem | null>(null)
  const [viewing, setViewing] = useState<Training | null>(null)
  const data = current.data

  // Open on the phase with work left whenever the role or service changes.
  const runId = data?.run?.id
  useEffect(() => {
    setPhase(null)
    setSelected(null)
  }, [roleId, runId])
  const activePhase = phase ?? (data ? pickPhase(data) : 'setup')

  const toggle = useMutation({
    mutationFn: ({
      item,
      done,
      note,
    }: {
      item: RunnerItem
      done: boolean
      note?: string | null
    }) =>
      unwrap(
        client.PUT('/api/v1/runner/runs/{runId}/items/{itemId}', {
          params: { path: { runId: data!.run!.id, itemId: item.itemId } },
          body: note === undefined ? { done } : { done, note },
        }),
      ),
    onMutate: async ({ item, done, note }) => {
      await qc.cancelQueries({ queryKey: key })
      const prev = qc.getQueryData<RunnerCurrent>(key)
      if (prev?.run) {
        const now = new Date().toISOString()
        qc.setQueryData<RunnerCurrent>(key, {
          ...prev,
          run: {
            ...prev.run,
            items: {
              ...prev.run.items,
              [item.itemId]: {
                done,
                doneAt: done ? now : null,
                note:
                  note === undefined
                    ? (prev.run.items[item.itemId]?.note ?? null)
                    : note,
                updatedAt: now,
              },
            },
          },
        })
      }
      return { prev }
    },
    onError: (e, _v, c) => {
      if (c?.prev) qc.setQueryData(key, c.prev)
      toast(`Not saved: ${(e as Error).message}`, 'bad')
    },
    onSuccess: ({ run }) => {
      const prev = qc.getQueryData<RunnerCurrent>(key)
      if (prev) qc.setQueryData<RunnerCurrent>(key, { ...prev, run })
    },
  })

  if (current.isLoading) return <Loading label="Loading checklist" />
  if (current.error) return <ErrorBox error={current.error} />
  if (!data) return null

  const isDone = (id: string) => !!data.run?.items[id]?.done
  const items =
    activePhase === 'training'
      ? []
      : data.items.filter((i) => i.phase === activePhase)
  const readOnly = data.readOnly || !data.run
  const sel = data.items.find((i) => i.itemId === selected) ?? null
  const progress = data.run?.progress
  const trainingFor = (item: RunnerItem) =>
    data.training.filter((t) => item.trainingIds.includes(t.id))
  const itemTitle = new Map(data.items.map((i) => [i.itemId, i.title]))
  const fetchFile = (id: string) =>
    rawFetch(`/api/v1/runner/files/${id}`, { cred })

  const onToggle = (item: RunnerItem) => {
    onActivity?.()
    if (readOnly) return
    toggle.mutate({ item, done: !isDone(item.itemId) })
  }
  const onSelect = (item: RunnerItem) => {
    onActivity?.()
    // Tapping the open step again closes it, except in the wide station's side panel.
    const wide =
      layout === 'station' && window.matchMedia('(min-width: 1024px)').matches
    setSelected(selected === item.itemId && !wide ? null : item.itemId)
  }

  const detail = (item: RunnerItem) => (
    <ItemDetail
      key={item.itemId}
      item={item}
      training={trainingFor(item)}
      note={data.run?.items[item.itemId]?.note ?? null}
      canEdit={!readOnly}
      saving={toggle.isPending}
      onSaveNote={(note) => {
        onActivity?.()
        toggle.mutate(
          { item, done: isDone(item.itemId), note },
          { onSuccess: () => toast('Note saved') },
        )
      }}
      canReport={!!data.run && !data.readOnly}
      onReport={() => setReporting(item)}
      onHelp={data.help ? undefined : () => setHelpFor(item)}
      onTraining={setViewing}
      compact={layout === 'phone'}
    />
  )

  return (
    <div
      className={cx(
        'mx-auto flex w-full flex-col gap-4',
        layout === 'station' ? 'max-w-6xl p-4 sm:p-6' : 'max-w-xl p-4',
      )}
    >
      {conn === 'offline' && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-bad-line bg-bad-bg px-4 py-3 text-sm font-semibold text-bad"
        >
          <Icon name="wifiOff" size={18} /> Connection lost. Retrying… Checks
          you make may not save until it’s back.
        </div>
      )}
      <header className="flex flex-wrap items-center gap-4">
        <div
          className="grid size-12 shrink-0 place-items-center rounded-xl text-lg font-bold text-on-role"
          style={{ background: data.role.color }}
        >
          {data.role.name[0]}
        </div>
        <div className="min-w-0 flex-1">
          <h1
            className={cx(
              'font-bold tracking-tight',
              layout === 'station' ? 'text-[26px]' : 'text-[22px]',
            )}
          >
            {data.role.name}
          </h1>
          <div className="text-sm text-muted">
            {data.service ? serviceLine(data.service) : 'No service right now'}
          </div>
        </div>
        {progress && (
          <div className="flex items-center gap-3">
            {layout === 'station' && (
              <div className="text-right text-sm text-soft">
                {progress.pct === 100
                  ? 'All done'
                  : `${progress.done} of ${progress.total}`}
              </div>
            )}
            <ProgressRing
              pct={progress.pct}
              size={layout === 'station' ? 64 : 52}
              label={<span className="text-sm font-bold">{progress.pct}%</span>}
            />
          </div>
        )}
      </header>
      {header}
      {data.run && !data.readOnly && data.service && (
        <HelpBar
          client={client}
          runId={data.run.id}
          help={data.help}
          selected={sel}
          large={layout === 'station'}
          onChanged={() => void qc.invalidateQueries({ queryKey: key })}
        />
      )}
      {helpFor && data.run && (
        <HelpSheet
          client={client}
          runId={data.run.id}
          item={helpFor}
          onClose={() => setHelpFor(null)}
          onSent={() => void qc.invalidateQueries({ queryKey: key })}
        />
      )}
      {data.readOnly && data.run && (
        <div className="rounded-xl border border-line bg-raised px-4 py-3 text-sm text-soft">
          This service is closed. The checklist is read-only.
        </div>
      )}

      {!data.service ? (
        <Empty title="Nothing scheduled right now">
          The checklist opens{' '}
          {data.items.length
            ? 'when the next service is close'
            : 'once a leader publishes it'}
          . This page updates by itself.
        </Empty>
      ) : !data.items.length ? (
        <Empty title="No checklist yet">
          A leader hasn’t published a checklist for this role.
        </Empty>
      ) : (
        <>
          <Tabs
            label="Phase"
            size={layout === 'station' ? 'lg' : 'md'}
            value={activePhase}
            onChange={(p) => {
              onActivity?.()
              setPhase(p)
              setSelected(null)
            }}
            options={[
              ...PHASES.map((p) => {
                const list = data.items.filter((i) => i.phase === p)
                return {
                  value: p as View,
                  label: (
                    <>
                      {phaseComplete(data, p) && (
                        <Icon
                          name="check"
                          size={18}
                          strokeWidth={3}
                          className="text-ok"
                        />
                      )}
                      {`${PHASE_LABEL[p]} ${list.filter((i) => isDone(i.itemId)).length}/${list.length}`}
                    </>
                  ),
                }
              }),
              ...(data.training.length
                ? [
                    {
                      value: 'training' as View,
                      label: 'Training',
                      count: data.training.length,
                    },
                  ]
                : []),
            ]}
          />
          {activePhase === 'training' ? (
            <section
              className="flex flex-col gap-2.5"
              aria-label={`Training for ${data.role.name}`}
            >
              {data.training.map((t) => {
                const items = t.attachments
                  .filter((a) => a.roleId === roleId && a.itemId)
                  .map((a) => itemTitle.get(a.itemId!))
                  .filter(Boolean)
                return (
                  <div key={t.id} className="flex flex-col gap-1">
                    <TrainingButton
                      training={t}
                      onOpen={() => {
                        onActivity?.()
                        setViewing(t)
                      }}
                    />
                    <span className="px-1 text-xs text-muted">
                      {items.length
                        ? `For: ${items.join(', ')}`
                        : `For all of ${data.role.name}`}
                    </span>
                  </div>
                )
              })}
            </section>
          ) : (
            <>
              {phaseComplete(data, activePhase) && (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-xl border border-ok/30 bg-ok-bg px-4 py-3 text-sm font-semibold text-ok"
                >
                  <Icon name="check" size={18} strokeWidth={3} />
                  {PHASE_LABEL[activePhase]} complete
                </div>
              )}
              <div
                className={cx(
                  layout === 'station' &&
                    'grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]',
                )}
              >
                <ul
                  className="flex flex-col gap-2.5"
                  aria-label={`${PHASE_LABEL[activePhase]} steps`}
                >
                  {items.length === 0 && (
                    <li className="rounded-xl border border-line bg-card p-5 text-sm text-muted">
                      Nothing in {PHASE_LABEL[activePhase]}.
                    </li>
                  )}
                  {items.map((item) => (
                    <li key={item.itemId}>
                      <ItemRow
                        item={item}
                        done={isDone(item.itemId)}
                        selected={selected === item.itemId}
                        readOnly={readOnly}
                        large={layout === 'station'}
                        onToggle={() => onToggle(item)}
                        onSelect={() => onSelect(item)}
                      />
                      {selected === item.itemId && (
                        <div
                          className={cx(
                            'mt-2',
                            layout === 'station' && 'lg:hidden',
                          )}
                        >
                          {detail(item)}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                {layout === 'station' && (
                  <aside className="hidden lg:sticky lg:top-4 lg:block lg:self-start">
                    {sel ? (
                      detail(sel)
                    ) : (
                      <div className="rounded-2xl border border-dashed border-line p-6 text-sm text-muted">
                        Tap a step’s name to see its details, tips and training,
                        or to report a problem.
                      </div>
                    )}
                  </aside>
                )}
              </div>
            </>
          )}
        </>
      )}
      {reporting && data.run && (
        <ReportSheet
          item={reporting}
          runId={data.run.id}
          cred={cred}
          onClose={() => setReporting(null)}
        />
      )}
      {viewing && (
        <TrainingViewer
          training={viewing}
          onClose={() => setViewing(null)}
          fetchFile={fetchFile}
        />
      )}
    </div>
  )
}

function ItemRow({
  item,
  done,
  selected,
  readOnly,
  large,
  onToggle,
  onSelect,
}: {
  item: RunnerItem
  done: boolean
  selected: boolean
  readOnly: boolean
  large: boolean
  onToggle: () => void
  onSelect: () => void
}) {
  const due = dueLabel(item, done)
  return (
    <div
      className={cx(
        'flex items-stretch rounded-2xl border bg-card transition-colors',
        selected ? 'border-accent bg-raised' : 'border-line',
      )}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={item.title}
        disabled={readOnly}
        onClick={onToggle}
        className={cx(
          'grid shrink-0 place-items-center disabled:cursor-not-allowed',
          large ? 'w-20' : 'w-16',
        )}
      >
        <span
          className={cx(
            'grid place-items-center rounded-[10px] border-2 transition-colors',
            large ? 'size-10' : 'size-8',
            done ? 'border-ok bg-ok text-on-accent' : 'border-dim',
          )}
        >
          {done && <Icon name="check" size={large ? 26 : 20} strokeWidth={3} />}
        </span>
      </button>
      <button
        type="button"
        onClick={onSelect}
        aria-expanded={selected}
        className={cx(
          'flex min-w-0 flex-1 flex-col items-start gap-1.5 py-3.5 pr-4 text-left',
          large ? 'min-h-20' : 'min-h-16',
        )}
      >
        <span
          className={cx(
            'font-semibold',
            large ? 'text-lg' : 'text-base',
            done ? 'text-muted line-through' : 'text-ink',
          )}
        >
          {item.title}
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <Chip tone={due.tone}>{due.text}</Chip>
          {item.required && !done && (
            <span className="text-xs font-semibold text-soft">Required</span>
          )}
          {item.oneOff && <Chip tone="info">This service only</Chip>}
          {item.tips.length > 0 && !done && (
            <span className="text-xs font-semibold text-warn">
              {item.tips.length} tip{item.tips.length > 1 ? 's' : ''}
            </span>
          )}
        </span>
      </button>
    </div>
  )
}

function TrainingButton({
  training,
  onOpen,
}: {
  training: Training
  onOpen: () => void
}) {
  const icon =
    training.type === 'video'
      ? 'video'
      : training.type === 'file'
        ? 'file'
        : 'guide'
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-12 items-center gap-3 rounded-xl border border-line bg-raised px-4 text-left text-sm font-semibold hover:bg-hover"
    >
      <Icon name={icon} size={18} className="text-accent-2" />
      <span>
        Training: {training.title}
        <span className="block text-xs font-normal text-muted">
          {training.type === 'video'
            ? 'Video'
            : training.type === 'file'
              ? (training.fileName ?? 'File')
              : 'Guide'}
        </span>
      </span>
    </button>
  )
}

function ItemDetail({
  item,
  training,
  note,
  canEdit,
  saving,
  onSaveNote,
  canReport,
  onReport,
  onHelp,
  onTraining,
  compact,
}: {
  item: RunnerItem
  training: Training[]
  note: string | null
  canEdit: boolean
  saving: boolean
  onSaveNote: (note: string | null) => void
  canReport: boolean
  onReport: () => void
  onHelp?: () => void
  onTraining: (t: Training) => void
  compact: boolean
}) {
  const [draft, setDraft] = useState(note ?? '')
  const [editing, setEditing] = useState(false)
  return (
    <div
      className={cx(
        'flex flex-col gap-3.5 rounded-2xl border border-line bg-card',
        compact ? 'p-4' : 'p-5',
      )}
    >
      {!compact && (
        <div className="text-xs font-semibold tracking-wider text-muted uppercase">
          Selected step
        </div>
      )}
      {!compact && <div className="text-lg font-semibold">{item.title}</div>}
      {item.details ? (
        <p className="text-sm leading-relaxed whitespace-pre-wrap text-soft">
          {item.details}
        </p>
      ) : (
        !compact && <p className="text-sm text-muted">No extra details.</p>
      )}
      {item.tips.map((t) => (
        <div
          key={t.id}
          className="rounded-xl border border-warn/30 bg-warn-bg px-4 py-3 text-sm leading-relaxed text-warn"
        >
          <strong>Tip:</strong> {t.text}
        </div>
      ))}
      {training.map((t) => (
        <TrainingButton key={t.id} training={t} onOpen={() => onTraining(t)} />
      ))}
      {editing ? (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-soft">Note</span>
            <Textarea
              rows={3}
              maxLength={1000}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Anything the next person should know"
              autoFocus
            />
          </label>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="primary"
              busy={saving}
              onClick={() => {
                onSaveNote(draft.trim() || null)
                setEditing(false)
              }}
            >
              Save note
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setDraft(note ?? '')
                setEditing(false)
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : note ? (
        <div className="rounded-xl border border-line bg-raised px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap text-soft">
          <strong className="text-ink">Note:</strong> {note}
          {canEdit && (
            <button
              type="button"
              className="ml-2 font-semibold text-accent-2 underline"
              onClick={() => {
                setDraft(note ?? '')
                setEditing(true)
              }}
            >
              Edit
            </button>
          )}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {canEdit && !editing && !note && (
          <Button
            onClick={() => {
              setDraft(note ?? '')
              setEditing(true)
            }}
          >
            <Icon name="edit" size={18} /> Add a note
          </Button>
        )}
        {canReport && (
          <Button onClick={onReport}>
            <Icon name="flag" size={18} /> Report a problem
          </Button>
        )}
        {canReport && onHelp && (
          <Button onClick={onHelp}>
            <Icon name="help" size={18} /> Ask for help
          </Button>
        )}
      </div>
    </div>
  )
}

function ReportSheet({
  item,
  runId,
  cred,
  onClose,
}: {
  item: RunnerItem
  runId: string
  cred: RunnerCredential
  onClose: () => void
}) {
  const qc = useQueryClient()
  const toast = useToast()
  const [text, setText] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!photo) return setPreview(null)
    const u = URL.createObjectURL(photo)
    setPreview(u)
    return () => URL.revokeObjectURL(u)
  }, [photo])
  const send = useMutation({
    mutationFn: async () => {
      const fd = new FormData()
      fd.set('runId', runId)
      fd.set('itemId', item.itemId)
      fd.set('text', text.trim())
      if (photo) fd.set('photo', photo, photo.name || 'photo.jpg')
      await rawFetch('/api/v1/runner/reports', {
        method: 'POST',
        body: fd,
        cred,
      })
    },
    onSuccess: () => {
      toast('Report sent. A leader will see it right away.')
      void qc.invalidateQueries({ queryKey: ['runner'] })
      onClose()
    },
  })
  return (
    <Modal
      open
      variant="sheet"
      onClose={onClose}
      title={
        <span>
          Report a problem
          <span className="block text-sm font-normal text-muted">
            {item.title}
          </span>
        </span>
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!text.trim() && !photo}
            busy={send.isPending}
            onClick={() => send.mutate()}
          >
            Send report
          </Button>
        </>
      }
    >
      <label className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium text-soft">
          What happened?
        </span>
        <Textarea
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Describe the problem"
          autoFocus
        />
      </label>
      <div className="flex flex-col gap-2">
        <span className="text-[13px] font-medium text-soft">Photo</span>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
          aria-label="Photo"
        />
        {preview ? (
          <div className="flex items-center gap-3">
            <img
              src={preview}
              alt="Photo to send"
              className="size-20 rounded-lg object-cover"
            />
            <Button size="sm" onClick={() => setPhoto(null)}>
              Remove
            </Button>
          </div>
        ) : (
          <Button
            onClick={() => fileRef.current?.click()}
            className="self-start"
          >
            <Icon name="camera" size={18} /> Take photo
          </Button>
        )}
      </div>
      <ErrorBox error={send.error} />
    </Modal>
  )
}
