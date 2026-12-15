import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { PHASES, time } from '@runbook/contract'
import { api, unwrap } from '../api/client'
import type { Phase, Role, TemplateItemInput } from '../api/types'
import {
  Button,
  Card,
  Checkbox,
  Chip,
  cx,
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
  Textarea,
  useToast,
} from '../components/ui'
import { qk, useRoles } from '../lib/queries'

export const PHASE_LABEL: Record<Phase, string> = {
  setup: 'Setup',
  service: 'Service',
  shutdown: 'Shutdown',
}
type DraftItem = TemplateItemInput & { key: string }
let keySeq = 0
const withKey = (i: TemplateItemInput): DraftItem => ({
  ...i,
  key: i.itemId ?? `new-${++keySeq}`,
})

/** Turn pasted text into checklist items: one per line, bullets and numbers stripped. */
export function parsePastedList(
  text: string,
  phase: Phase,
  required: boolean,
): TemplateItemInput[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*•–]|\d+[.)]|\[[ xX]?\])\s*/, '').trim())
    .filter(Boolean)
    .map((line) => {
      const req = /^!/.test(line) || /\(required\)$/i.test(line)
      const title = line
        .replace(/^!\s*/, '')
        .replace(/\s*\(required\)$/i, '')
        .slice(0, 200)
      return {
        phase,
        title,
        required: required || req,
        details: null,
        dueOffsetMin: null,
      }
    })
}

export function RolesPage() {
  const roles = useRoles()
  const search = useSearch({ strict: false }) as { roleId?: string }
  const navigate = useNavigate()
  const [newRole, setNewRole] = useState(false)
  const selectedId = search.roleId ?? roles.data?.[0]?.id
  const selected = roles.data?.find((r) => r.id === selectedId)

  return (
    <>
      <PageHeader
        eyebrow="Roles & checklists"
        title={selected?.name ?? 'Roles & checklists'}
        actions={selected && <TemplateActions role={selected} />}
      />
      {roles.isLoading ? (
        <Loading />
      ) : (
        <div className="flex flex-wrap items-start gap-6">
          <section
            className="-mx-4 flex min-w-0 basis-full gap-1.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-[1_1_220px] sm:flex-col sm:gap-1 sm:overflow-visible sm:px-0 sm:pb-0"
            aria-label="Roles"
          >
            {roles.data?.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() =>
                  void navigate({
                    to: '/admin/roles',
                    search: { roleId: r.id },
                  })
                }
                className={cx(
                  'flex min-h-11 flex-none items-center gap-3 rounded-[10px] border px-3 text-left text-sm font-medium whitespace-nowrap sm:flex-auto sm:border-transparent',
                  r.id === selectedId
                    ? 'border-accent bg-active text-strong'
                    : 'border-line text-soft hover:bg-raised',
                )}
              >
                <span
                  className="size-2.5 flex-none rounded-full"
                  style={{ background: r.color }}
                />
                <span className="flex-1 truncate">{r.name}</span>
                <span className="text-xs text-muted">{r.itemCount}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => setNewRole(true)}
              className="flex min-h-11 flex-none items-center gap-3 rounded-[10px] border border-dashed border-line px-3 text-sm font-medium whitespace-nowrap text-accent-2 hover:bg-raised sm:border-transparent"
            >
              <Icon name="plus" size={16} /> New role
            </button>
          </section>
          <section className="min-w-0 flex-[3_1_520px]">
            {selected ? (
              <TemplateEditor key={selected.id} role={selected} />
            ) : (
              <Empty
                title="Create your first role"
                action={
                  <Button variant="primary" onClick={() => setNewRole(true)}>
                    New role
                  </Button>
                }
              >
                A role is a volunteer position like ProPresenter, Sound or
                Camera 1. Each one gets its own Setup, Service and Shutdown
                checklist.
              </Empty>
            )}
          </section>
        </div>
      )}
      {newRole && (
        <NewRoleDialog
          onClose={() => setNewRole(false)}
          onCreated={(id) =>
            void navigate({ to: '/admin/roles', search: { roleId: id } })
          }
        />
      )}
    </>
  )
}

function TemplateActions({ role }: { role: Role }) {
  const qc = useQueryClient()
  const toast = useToast()
  const tpl = useQuery({
    queryKey: qk.template(role.id),
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/roles/{id}/template', {
          params: { path: { id: role.id } },
        }),
      ),
  })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk.template(role.id) })
    void qc.invalidateQueries({ queryKey: qk.roles })
  }
  const publish = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/api/v1/roles/{id}/template/publish', {
          params: { path: { id: role.id } },
        }),
      ),
    onSuccess: (t) => {
      toast(`Published v${t.version}`)
      refresh()
    },
    onError: (e) => toast((e as Error).message, 'bad'),
  })
  const discard = useMutation({
    mutationFn: () =>
      unwrap(
        api.DELETE('/api/v1/roles/{id}/template/draft', {
          params: { path: { id: role.id } },
        }),
      ),
    onSuccess: refresh,
  })
  const draft = tpl.data?.draft
  const live = tpl.data?.live
  return (
    <>
      <span className="inline-flex min-h-11 items-center">
        {draft ? (
          <Chip tone="warn">
            Draft · v{draft.version}
            {live ? ` (live: v${live.version})` : ''}
          </Chip>
        ) : live ? (
          <Chip tone="ok">Live · v{live.version}</Chip>
        ) : (
          <Chip>Not published</Chip>
        )}
      </span>
      <Button onClick={() => setSettingsOpen(true)}>Role settings</Button>
      {draft && live && (
        <Button
          busy={discard.isPending}
          onClick={() =>
            confirm('Discard the draft and go back to the live version?') &&
            discard.mutate()
          }
        >
          Discard
        </Button>
      )}
      <Button
        variant="primary"
        disabled={!draft}
        busy={publish.isPending}
        onClick={() => publish.mutate()}
      >
        {draft ? `Publish v${draft.version}` : 'Published'}
      </Button>
      {settingsOpen && (
        <RoleSettingsDialog
          role={role}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </>
  )
}

function TemplateEditor({ role }: { role: Role }) {
  const qc = useQueryClient()
  const toast = useToast()
  const tpl = useQuery({
    queryKey: qk.template(role.id),
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/roles/{id}/template', {
          params: { path: { id: role.id } },
        }),
      ),
  })
  const tips = useQuery({
    queryKey: qk.tips(role.id),
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/tips', { params: { query: { roleId: role.id } } }),
      ),
  })
  const training = useQuery({
    queryKey: qk.training,
    queryFn: () =>
      unwrap(api.GET('/api/v1/training', { params: { query: {} } })),
  })
  const [phase, setPhase] = useState<Phase>('setup')
  const [items, setItems] = useState<DraftItem[] | null>(null)
  const [editing, setEditing] = useState<DraftItem | 'new' | null>(null)
  const [pasting, setPasting] = useState(false)

  const source = tpl.data?.draft ?? tpl.data?.live
  useEffect(() => {
    if (tpl.data) setItems((source?.items ?? []).map(withKey))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tpl.data])

  const save = useMutation({
    mutationFn: (next: DraftItem[]) =>
      unwrap(
        api.PUT('/api/v1/roles/{id}/template', {
          params: { path: { id: role.id } },
          body: {
            items: next.map(({ key: _k, ...i }) => ({
              ...i,
              details: i.details ?? null,
              dueOffsetMin: i.dueOffsetMin ?? null,
            })),
          },
        }),
      ),
    onSuccess: (draft) => {
      qc.setQueryData(qk.template(role.id), (old: typeof tpl.data) =>
        old ? { ...old, draft } : old,
      )
      void qc.invalidateQueries({ queryKey: qk.roles })
    },
    onError: (e) => toast((e as Error).message, 'bad'),
  })
  const commit = (next: DraftItem[]) => {
    setItems(next)
    save.mutate(next)
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )
  const visible = useMemo(
    () => (items ?? []).filter((i) => i.phase === phase),
    [items, phase],
  )

  if (tpl.isLoading || !items) return <Loading />

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return
    const from = visible.findIndex((i) => i.key === e.active.id)
    const to = visible.findIndex((i) => i.key === e.over!.id)
    const reordered = arrayMove(visible, from, to)
    commit(
      [...items.filter((i) => i.phase !== phase), ...reordered].sort(
        (a, b) => PHASES.indexOf(a.phase) - PHASES.indexOf(b.phase),
      ),
    )
  }

  const extrasFor = (i: DraftItem) => {
    const t = (training.data ?? []).filter((x) =>
      x.attachments.some((a) => a.roleId === role.id && a.itemId === i.itemId),
    ).length
    const n = (tips.data ?? []).filter((x) => x.itemId === i.itemId).length
    const parts = [
      t ? 'Training' : '',
      n ? `${n} tip${n > 1 ? 's' : ''}` : '',
    ].filter(Boolean)
    return parts.length ? parts.join(' · ') : 'No extras'
  }

  return (
    <div className="flex flex-col gap-4">
      <Tabs
        label="Phase"
        value={phase}
        onChange={setPhase}
        options={PHASES.map((p) => ({
          value: p,
          label: PHASE_LABEL[p],
          count: items.filter((i) => i.phase === p).length,
        }))}
      />
      <ErrorBox error={save.error} />
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
      >
        <SortableContext
          items={visible.map((i) => i.key)}
          strategy={verticalListSortingStrategy}
        >
          <ul
            className="flex flex-col gap-2.5"
            aria-label={`${PHASE_LABEL[phase]} items`}
          >
            {visible.map((i) => (
              <SortableRow
                key={i.key}
                item={i}
                extras={extrasFor(i)}
                onEdit={() => setEditing(i)}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      {visible.length === 0 && (
        <div className="text-sm text-muted">
          No {PHASE_LABEL[phase].toLowerCase()} items yet.
        </div>
      )}
      <div className="flex flex-wrap gap-2.5">
        <Button onClick={() => setEditing('new')}>
          <Icon name="plus" size={16} /> Add item
        </Button>
        <Button variant="ghost" onClick={() => setPasting(true)}>
          or paste a list
        </Button>
        {save.isPending && (
          <span className="self-center text-xs text-muted">Saving draft…</span>
        )}
      </div>
      {editing && (
        <ItemDialog
          role={role}
          item={editing === 'new' ? null : editing}
          phase={phase}
          onClose={() => setEditing(null)}
          onSave={(it) => {
            if (editing === 'new') commit([...items, withKey(it)])
            else
              commit(
                items.map((x) => (x.key === editing.key ? { ...x, ...it } : x)),
              )
            setEditing(null)
          }}
          onDelete={
            editing === 'new'
              ? undefined
              : () => {
                  commit(items.filter((x) => x.key !== editing.key))
                  setEditing(null)
                }
          }
        />
      )}
      {pasting && (
        <PasteDialog
          phase={phase}
          onClose={() => setPasting(false)}
          onAdd={(list) => {
            commit([...items, ...list.map(withKey)])
            setPasting(false)
            toast(`Added ${list.length} item${list.length === 1 ? '' : 's'}`)
          }}
        />
      )}
    </div>
  )
}

function SortableRow({
  item,
  extras,
  onEdit,
}: {
  item: DraftItem
  extras: string
  onEdit: () => void
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.key })
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cx(isDragging && 'relative z-10 opacity-80')}
    >
      <Card className="flex items-stretch gap-1 pr-4">
        <button
          type="button"
          className="flex w-10 flex-none cursor-grab items-center justify-center text-dim hover:text-soft"
          aria-label={`Reorder ${item.title}`}
          {...attributes}
          {...listeners}
        >
          <Icon name="grip" strokeWidth={3} />
        </button>
        <button
          type="button"
          onClick={onEdit}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-3 py-3.5 text-left"
        >
          <div className="min-w-0 flex-[1_1_240px]">
            <div className="text-[15px] font-semibold">{item.title}</div>
            <div className="truncate text-[13px] text-muted">
              {item.details || 'No description'}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-soft">
            <Chip tone={item.required ? 'bad' : 'idle'}>
              {item.required ? 'Required' : 'Optional'}
            </Chip>
            <span className="min-w-28">
              {time.formatOffset(item.dueOffsetMin ?? null, item.phase)}
            </span>
            <span className="min-w-20 text-muted">{extras}</span>
          </div>
        </button>
      </Card>
    </li>
  )
}

function ItemDialog({
  role,
  item,
  phase,
  onClose,
  onSave,
  onDelete,
}: {
  role: Role
  item: DraftItem | null
  phase: Phase
  onClose: () => void
  onSave: (i: TemplateItemInput) => void
  onDelete?: () => void
}) {
  const [title, setTitle] = useState(item?.title ?? '')
  const [details, setDetails] = useState(item?.details ?? '')
  const [required, setRequired] = useState(item?.required ?? true)
  const [itemPhase, setItemPhase] = useState<Phase>(item?.phase ?? phase)
  const [hasDue, setHasDue] = useState(
    item?.dueOffsetMin !== null && item?.dueOffsetMin !== undefined,
  )
  const [dueMin, setDueMin] = useState(Math.abs(item?.dueOffsetMin ?? 30))
  const [dueDir, setDueDir] = useState<'before' | 'after'>(
    (item?.dueOffsetMin ?? -1) < 0 ? 'before' : 'after',
  )
  const [err, setErr] = useState('')
  const anchor = itemPhase === 'shutdown' ? 'end' : 'start'
  const submit = () => {
    if (!title.trim()) return setErr('Enter a title')
    onSave({
      itemId: item?.itemId,
      phase: itemPhase,
      title: title.trim(),
      details: details.trim() || null,
      required,
      dueOffsetMin: hasDue ? (dueDir === 'before' ? -dueMin : dueMin) : null,
    })
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={
        item ? 'Edit item' : `New ${PHASE_LABEL[phase].toLowerCase()} item`
      }
      footer={
        <>
          {onDelete && (
            <Button
              variant="danger"
              className="mr-auto"
              onClick={() =>
                confirm('Remove this item from the draft?') && onDelete()
              }
            >
              Remove
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit}>
            {item ? 'Save' : 'Add item'}
          </Button>
        </>
      }
    >
      <Field label="Title" htmlFor="ititle" error={err}>
        <Input
          id="ititle"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          maxLength={200}
        />
      </Field>
      <Field
        label="Details (optional)"
        htmlFor="idetails"
        hint="Shown on the item detail for volunteers"
      >
        <Textarea
          id="idetails"
          rows={3}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Phase" htmlFor="iphase">
          <Select
            id="iphase"
            value={itemPhase}
            onChange={(e) => setItemPhase(e.target.value as Phase)}
          >
            {PHASES.map((p) => (
              <option key={p} value={p}>
                {PHASE_LABEL[p]}
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex items-end">
          <Checkbox
            checked={required}
            onChange={setRequired}
            label="Required"
          />
        </div>
      </div>
      <div className="flex flex-col gap-2 rounded-[12px] border border-line p-3">
        <Checkbox
          checked={hasDue}
          onChange={setHasDue}
          label="Has a deadline"
        />
        {hasDue && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Input
              aria-label="Minutes"
              type="number"
              min={0}
              max={1440}
              className="w-24"
              value={dueMin}
              onChange={(e) =>
                setDueMin(Math.max(0, Number(e.target.value) || 0))
              }
            />
            <span>min</span>
            <Select
              aria-label="Before or after"
              className="w-28"
              value={dueDir}
              onChange={(e) => setDueDir(e.target.value as 'before' | 'after')}
            >
              <option value="before">before</option>
              <option value="after">after</option>
            </Select>
            <span>the service {anchor}</span>
          </div>
        )}
      </div>
      {item?.itemId && <ItemTips roleId={role.id} itemId={item.itemId} />}
    </Modal>
  )
}

function ItemTips({ roleId, itemId }: { roleId: string; itemId: string }) {
  const qc = useQueryClient()
  const tips = useQuery({
    queryKey: qk.tips(roleId),
    queryFn: () =>
      unwrap(api.GET('/api/v1/tips', { params: { query: { roleId } } })),
  })
  const [text, setText] = useState('')
  const refresh = () => void qc.invalidateQueries({ queryKey: qk.tips(roleId) })
  const add = useMutation({
    mutationFn: () =>
      unwrap(api.POST('/api/v1/tips', { body: { roleId, itemId, text } })),
    onSuccess: () => {
      setText('')
      refresh()
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) =>
      unwrap(api.DELETE('/api/v1/tips/{id}', { params: { path: { id } } })),
    onSuccess: refresh,
  })
  const mine = (tips.data ?? []).filter((t) => t.itemId === itemId)
  return (
    <div className="flex flex-col gap-2">
      <div className="text-[13px] font-medium text-soft">
        Tips (shown beside this item in every version)
      </div>
      {mine.map((t) => (
        <div
          key={t.id}
          className="flex items-start gap-2 rounded-[10px] bg-warn-bg px-3 py-2 text-sm text-warn"
        >
          <span className="flex-1">{t.text}</span>
          <button
            type="button"
            className="text-warn/70 hover:text-warn"
            aria-label="Delete tip"
            onClick={() => remove.mutate(t.id)}
          >
            <Icon name="x" size={16} />
          </button>
        </div>
      ))}
      <div className="flex gap-2">
        <Input
          aria-label="New tip"
          placeholder="Add a tip"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button
          disabled={!text.trim()}
          busy={add.isPending}
          onClick={() => add.mutate()}
        >
          Add
        </Button>
      </div>
    </div>
  )
}

function PasteDialog({
  phase,
  onClose,
  onAdd,
}: {
  phase: Phase
  onClose: () => void
  onAdd: (items: TemplateItemInput[]) => void
}) {
  const [text, setText] = useState('')
  const [required, setRequired] = useState(true)
  const parsed = parsePastedList(text, phase, required)
  return (
    <Modal
      open
      onClose={onClose}
      title={`Paste ${PHASE_LABEL[phase].toLowerCase()} items`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!parsed.length}
            onClick={() => onAdd(parsed)}
          >
            Add {parsed.length || ''} item{parsed.length === 1 ? '' : 's'}
          </Button>
        </>
      }
    >
      <Field
        label="One item per line"
        htmlFor="paste"
        hint="Bullets and numbers are removed. Start a line with ! to mark only that one required."
      >
        <Textarea
          id="paste"
          rows={8}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            'Power on the console\nCheck wireless mic batteries\nLine check every input'
          }
        />
      </Field>
      <Checkbox
        checked={required}
        onChange={setRequired}
        label="Mark all as required"
      />
    </Modal>
  )
}

function NewRoleDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: (id: string) => void
}) {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const create = useMutation({
    mutationFn: () =>
      unwrap(api.POST('/api/v1/roles', { body: { name: name.trim() } })),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk.roles })
      onCreated(r.id)
      onClose()
    },
  })
  return (
    <Modal
      open
      onClose={onClose}
      title="New role"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!name.trim()}
            busy={create.isPending}
            onClick={() => create.mutate()}
          >
            Create role
          </Button>
        </>
      }
    >
      <Field
        label="Name"
        htmlFor="rolename"
        hint="A volunteer position, like Sound or Camera 1"
      >
        <Input
          id="rolename"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && name.trim() && create.mutate()}
        />
      </Field>
      <ErrorBox error={create.error} />
    </Modal>
  )
}

const COLORS = [
  '#7AA2FF',
  '#6EE7A8',
  '#F6C066',
  '#C4A5FF',
  '#FF9A9A',
  '#5FD3D8',
  '#F0A6CA',
  '#B8E986',
]

function RoleSettingsDialog({
  role,
  onClose,
}: {
  role: Role
  onClose: () => void
}) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const toast = useToast()
  const [name, setName] = useState(role.name)
  const [color, setColor] = useState(role.color)
  const done = () => {
    void qc.invalidateQueries({ queryKey: qk.roles })
    onClose()
  }
  const save = useMutation({
    mutationFn: (body: { name?: string; color?: string; archived?: boolean }) =>
      unwrap(
        api.PATCH('/api/v1/roles/{id}', {
          params: { path: { id: role.id } },
          body,
        }),
      ),
    onSuccess: done,
  })
  const remove = useMutation({
    mutationFn: () =>
      unwrap(
        api.DELETE('/api/v1/roles/{id}', { params: { path: { id: role.id } } }),
      ),
    onSuccess: () => {
      toast('Role deleted')
      void navigate({ to: '/admin/roles', search: {} })
      done()
    },
  })
  return (
    <Modal
      open
      onClose={onClose}
      title="Role settings"
      footer={
        <>
          <Button
            variant="primary"
            busy={save.isPending}
            onClick={() => save.mutate({ name, color })}
          >
            Save
          </Button>
        </>
      }
    >
      <Field label="Name" htmlFor="rsname">
        <Input
          id="rsname"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <div className="flex flex-col gap-1.5">
        <div className="text-[13px] font-medium text-soft">Color</div>
        <div className="flex flex-wrap gap-2">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Color ${c}`}
              aria-pressed={c === color}
              onClick={() => setColor(c)}
              className={cx(
                'size-9 rounded-full border-2',
                c === color ? 'border-strong' : 'border-transparent',
              )}
              style={{ background: c }}
            />
          ))}
        </div>
      </div>
      <ErrorBox error={save.error ?? remove.error} />
      <div className="flex flex-col gap-2 border-t border-line pt-4">
        <div className="text-[13px] text-muted">
          Archiving hides the role from stations, links and new services, and
          keeps its history.
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => save.mutate({ archived: true })}>
            Archive role
          </Button>
          <Button
            variant="danger"
            busy={remove.isPending}
            onClick={() =>
              confirm(
                `Delete ${role.name}? This only works if it has no checklist history.`,
              ) && remove.mutate()
            }
          >
            Delete role
          </Button>
        </div>
      </div>
    </Modal>
  )
}
