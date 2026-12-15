import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { PHASES, time } from '@runbook/contract'
import { api, unwrap } from '../api/client'
import type { Phase, Service } from '../api/types'
import {
  Button,
  Checkbox,
  Chip,
  ErrorBox,
  Field,
  Icon,
  Input,
  Modal,
  Select,
  useToast,
} from '../components/ui'
import { qk, useRoles } from '../lib/queries'
import { PHASE_LABEL } from './RolesPage'

export interface DraftStep {
  key: string
  itemId?: string
  roleId: string
  phase: Phase
  title: string
  required: boolean
  dueOffsetMin: number | null
}

let seq = 0

/** Turn the deadline fields into an offset: minutes before start (negative) or after. */
export function stepOffset(
  phase: Phase,
  minutes: string,
  dir: 'before' | 'after',
): number | null {
  const n = Number(minutes)
  if (!minutes.trim() || !Number.isFinite(n) || n < 0) return null
  if (phase === 'shutdown') return Math.round(n) // after the end
  return dir === 'before' ? -Math.round(n) : Math.round(n)
}

/**
 * One-off steps: extra checklist steps for a single service (a baptism, a
 * guest speaker's video). They don't change the role's normal checklist.
 */
export function StepsDialog({
  service,
  onClose,
}: {
  service: Service
  onClose: () => void
}) {
  const qc = useQueryClient()
  const toast = useToast()
  const roles = useRoles()
  const activeRoles = (roles.data ?? []).filter((r) => !r.archived)
  const [steps, setSteps] = useState<DraftStep[]>(() =>
    service.extraSteps.map((s) => ({
      key: s.itemId,
      itemId: s.itemId,
      roleId: s.roleId,
      phase: s.phase,
      title: s.title,
      required: s.required,
      dueOffsetMin: s.dueOffsetMin,
    })),
  )
  const [roleId, setRoleId] = useState('')
  const [phase, setPhase] = useState<Phase>('setup')
  const [title, setTitle] = useState('')
  const [required, setRequired] = useState(true)
  const [dueMin, setDueMin] = useState('')
  const [dueDir, setDueDir] = useState<'before' | 'after'>('before')
  const pickedRole = roleId || activeRoles[0]?.id || ''

  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT('/api/v1/services/{id}/steps', {
          params: { path: { id: service.id } },
          body: {
            steps: steps.map((s) => ({
              itemId: s.itemId,
              roleId: s.roleId,
              phase: s.phase,
              title: s.title,
              required: s.required,
              details: null,
              dueOffsetMin: s.dueOffsetMin,
            })),
          },
        }),
      ),
    onSuccess: () => {
      toast('Steps saved')
      void qc.invalidateQueries({ queryKey: qk.services })
      void qc.invalidateQueries({ queryKey: qk.dashboard })
      onClose()
    },
  })

  const add = () => {
    if (!title.trim() || !pickedRole) return
    setSteps((s) => [
      ...s,
      {
        key: `new-${++seq}`,
        roleId: pickedRole,
        phase,
        title: title.trim().slice(0, 200),
        required,
        dueOffsetMin: stepOffset(phase, dueMin, dueDir),
      },
    ])
    setTitle('')
    setDueMin('')
  }
  const roleName = (id: string) =>
    roles.data?.find((r) => r.id === id)?.name ?? 'Unknown role'
  const grouped = activeRoles
    .map((r) => ({
      role: r,
      steps: steps
        .filter((s) => s.roleId === r.id)
        .sort((a, b) => PHASES.indexOf(a.phase) - PHASES.indexOf(b.phase)),
    }))
    .filter((g) => g.steps.length)
  const orphans = steps.filter(
    (s) => !activeRoles.some((r) => r.id === s.roleId),
  )

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`Extra steps for ${service.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            busy={save.isPending}
            onClick={() => save.mutate()}
          >
            Save steps
          </Button>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-soft">
        Add steps for this service only, like “Set up the baptism mic” or “Play
        the guest video”. They show up on that role’s checklist with a{' '}
        <Chip tone="info">This service only</Chip> tag, and the normal checklist
        stays the same for every other week.
      </p>

      {steps.length === 0 ? (
        <div className="rounded-[12px] border border-dashed border-line p-4 text-center text-sm text-muted">
          No extra steps yet.
        </div>
      ) : (
        <div className="flex flex-col gap-3" aria-label="Extra steps">
          {[
            ...grouped,
            ...(orphans.length
              ? [{ role: null, steps: orphans } as const]
              : []),
          ].map((g) => (
            <div
              key={g.role?.id ?? 'orphans'}
              className="flex flex-col gap-1.5"
            >
              <div className="text-[13px] font-semibold text-soft">
                {g.role?.name ?? 'Archived roles'}
              </div>
              {g.steps.map((s) => (
                <div
                  key={s.key}
                  className="flex items-center gap-3 rounded-[10px] border border-line bg-raised px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-medium [overflow-wrap:anywhere]">
                      {s.title}
                    </div>
                    <div className="text-xs text-muted">
                      {PHASE_LABEL[s.phase]}
                      {s.required ? ' · Required' : ' · Optional'}
                      {s.dueOffsetMin !== null &&
                        ` · ${time.formatOffset(s.dueOffsetMin, s.phase)}`}
                      {!g.role && ` · ${roleName(s.roleId)}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="-m-1 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-bad"
                    aria-label={`Remove ${s.title}`}
                    onClick={() =>
                      setSteps((all) => all.filter((x) => x.key !== s.key))
                    }
                  >
                    <Icon name="trash" size={18} />
                  </button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      <form
        className="flex flex-col gap-3 rounded-[12px] border border-line p-4"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <div className="text-sm font-semibold">Add a step</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Role" htmlFor="xs-role">
            <Select
              id="xs-role"
              value={pickedRole}
              onChange={(e) => setRoleId(e.target.value)}
            >
              {activeRoles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Phase" htmlFor="xs-phase">
            <Select
              id="xs-phase"
              value={phase}
              onChange={(e) => setPhase(e.target.value as Phase)}
            >
              {PHASES.map((p) => (
                <option key={p} value={p}>
                  {PHASE_LABEL[p]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Step" htmlFor="xs-title">
          <Input
            id="xs-title"
            value={title}
            maxLength={200}
            placeholder="Set up the baptism mic"
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <div className="flex flex-wrap items-end gap-3">
          <Field
            label={
              phase === 'shutdown'
                ? 'Due minutes after the end (optional)'
                : 'Due (optional)'
            }
            htmlFor="xs-due"
          >
            <div className="flex gap-2">
              <Input
                id="xs-due"
                type="number"
                inputMode="numeric"
                min={0}
                max={600}
                className="w-24"
                placeholder="min"
                value={dueMin}
                onChange={(e) => setDueMin(e.target.value)}
              />
              {phase !== 'shutdown' && (
                <Select
                  aria-label="Before or after start"
                  className="w-auto"
                  value={dueDir}
                  onChange={(e) =>
                    setDueDir(e.target.value as 'before' | 'after')
                  }
                >
                  <option value="before">min before start</option>
                  <option value="after">min after start</option>
                </Select>
              )}
            </div>
          </Field>
          <Checkbox
            checked={required}
            onChange={setRequired}
            label="Required"
          />
        </div>
        <div>
          <Button type="submit" disabled={!title.trim() || !pickedRole}>
            <Icon name="plus" size={16} /> Add step
          </Button>
        </div>
      </form>
      <ErrorBox error={save.error} />
    </Modal>
  )
}
