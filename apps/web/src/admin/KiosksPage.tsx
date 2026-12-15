import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { api, unwrap } from '../api/client'
import type { Device, Role, RoleLink } from '../api/types'
import {
  Button,
  Card,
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
  useToast,
} from '../components/ui'
import { qk, useRoles, useSettings } from '../lib/queries'

export const formatCode = (c: string) => `${c.slice(0, 4)} ${c.slice(4)}`

export function useQr(text: string | null, size = 240) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!text) return
    let live = true
    void QRCode.toDataURL(text, {
      width: size,
      margin: 1,
      color: { dark: '#0E1116', light: '#FFFFFF' },
    }).then((u) => live && setUrl(u))
    return () => {
      live = false
    }
  }, [text, size])
  return url
}

function seen(d: Device): string {
  if (d.revokedAt) return 'revoked'
  if (d.online) return 'active now'
  if (!d.lastSeenAt) return 'never seen'
  const mins = Math.round(
    (Date.now() - new Date(d.lastSeenAt).getTime()) / 60_000,
  )
  if (mins < 60) return `active ${mins} min ago`
  return `last seen ${new Date(d.lastSeenAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`
}

export function KiosksPage() {
  const roles = useRoles()
  const settings = useSettings()
  const devices = useQuery({
    queryKey: qk.devices,
    queryFn: () => unwrap(api.GET('/api/v1/devices')),
    refetchInterval: 30_000,
  })
  const links = useQuery({
    queryKey: qk.links,
    queryFn: () => unwrap(api.GET('/api/v1/role-links')),
  })
  const [editing, setEditing] = useState<Device | null>(null)
  const roleName = (id: string) =>
    roles.data?.find((r) => r.id === id)?.name ?? 'Removed role'

  return (
    <>
      <PageHeader
        eyebrow="Stations and public links"
        title="Kiosks & links"
        actions={
          <Link
            to="/admin/kiosks/print"
            className="inline-flex min-h-11 items-center gap-2 rounded-[10px] border border-line bg-raised px-4 text-sm font-semibold hover:bg-hover"
          >
            <Icon name="printer" size={18} /> Print QR codes
          </Link>
        }
      />
      {roles.data && (
        <PairPanel
          roles={roles.data}
          publicUrl={settings.data?.publicUrl ?? window.location.origin}
        />
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-base font-semibold">Stations</h2>
        {devices.isLoading ? (
          <Loading />
        ) : devices.data?.length === 0 ? (
          <Empty title="No stations paired yet">
            Pair an iPad (or any browser at /station) with a code above.
          </Empty>
        ) : (
          devices.data?.map((d) => (
            <StationRow
              key={d.id}
              device={d}
              roleNames={d.roleIds.map(roleName).join(' + ')}
              onEdit={() => setEditing(d)}
            />
          ))
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-base font-semibold">Role links for phones</h2>
        <p className="-mt-1 text-sm text-muted">
          Anyone with a role link can check that role’s list. Rotate a link to
          stop the old one working.
        </p>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3.5">
          {roles.data?.map((r) => (
            <LinkCard
              key={r.id}
              role={r}
              link={links.data?.find((l) => l.roleId === r.id) ?? null}
            />
          ))}
        </div>
      </section>
      {editing && roles.data && (
        <StationDialog
          device={editing}
          roles={roles.data}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
}

function RolePicker({
  roles,
  selected,
  onChange,
}: {
  roles: Role[]
  selected: string[]
  onChange: (ids: string[]) => void
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {roles.map((r) => {
        const on = selected.includes(r.id)
        return (
          <button
            key={r.id}
            type="button"
            aria-pressed={on}
            onClick={() =>
              onChange(
                on ? selected.filter((x) => x !== r.id) : [...selected, r.id],
              )
            }
            className={cx(
              'min-h-11 rounded-[10px] border px-4 text-sm font-semibold',
              on
                ? 'border-accent bg-active text-strong'
                : 'border-line bg-card text-soft hover:bg-hover',
            )}
          >
            {r.name}
          </button>
        )
      })}
    </div>
  )
}

function PairPanel({ roles, publicUrl }: { roles: Role[]; publicUrl: string }) {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [now, setNow] = useState(Date.now())
  const qr = useQr(publicUrl, 200)
  const create = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/api/v1/devices/pairing-codes', {
          body: { roleIds: selected, name: name.trim() || undefined },
        }),
      ),
  })
  useEffect(() => {
    if (!create.data) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [create.data])
  useEffect(() => {
    // A newly paired station shows up in the list without a refresh.
    if (create.data) void qc.invalidateQueries({ queryKey: qk.devices })
  }, [now, create.data, qc])
  const left = create.data
    ? Math.max(
        0,
        Math.round((new Date(create.data.expiresAt).getTime() - now) / 1000),
      )
    : 0
  const expired = create.data && left === 0

  return (
    <Card className="flex flex-wrap gap-6 p-5">
      <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-3">
        <div className="text-[13px] text-muted">
          {create.data && !expired
            ? `Pairing code · expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
            : 'Pair a new iPad'}
        </div>
        {create.data && !expired ? (
          <div
            className="font-mono text-[44px] font-bold tracking-[0.12em] text-accent-2"
            aria-label="Pairing code"
          >
            {formatCode(create.data.code)}
          </div>
        ) : (
          <div className="text-sm text-soft">
            Name the station, choose its roles, then create a one-time code.
          </div>
        )}
        <div className="text-sm leading-relaxed text-soft">
          On the iPad, open Runbook, enter{' '}
          <strong className="text-ink">{publicUrl}</strong> (or scan the code),
          then this pairing code. In a browser, open{' '}
          <span className="text-ink">
            {publicUrl.replace(/\/$/, '')}/station
          </span>
          . The station opens to its roles and remembers the last one used.
        </div>
        {qr && (
          <img
            src={qr}
            alt={`QR code for ${publicUrl}`}
            className="size-28 rounded-lg"
          />
        )}
      </div>
      <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-3">
        <Field label="Station name" htmlFor="sname">
          <Input
            id="sname"
            placeholder="Sound booth iPad"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <div className="text-[13px] font-medium text-soft">
          Roles at this station
        </div>
        <RolePicker roles={roles} selected={selected} onChange={setSelected} />
        <ErrorBox error={create.error} />
        <div>
          <Button
            variant="primary"
            disabled={!selected.length}
            busy={create.isPending}
            onClick={() => create.mutate()}
          >
            {create.data ? 'Create a new code' : 'Create pairing code'}
          </Button>
        </div>
      </div>
    </Card>
  )
}

function StationRow({
  device,
  roleNames,
  onEdit,
}: {
  device: Device
  roleNames: string
  onEdit: () => void
}) {
  const qc = useQueryClient()
  const toast = useToast()
  const refresh = () => void qc.invalidateQueries({ queryKey: qk.devices })
  const revoke = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/api/v1/devices/{id}/revoke', {
          params: { path: { id: device.id } },
        }),
      ),
    onSuccess: () => (toast('Station revoked'), refresh()),
  })
  const remove = useMutation({
    mutationFn: () =>
      unwrap(
        api.DELETE('/api/v1/devices/{id}', {
          params: { path: { id: device.id } },
        }),
      ),
    onSuccess: refresh,
  })
  return (
    <Card className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
      <div className="min-w-0 flex-[1_1_14rem]">
        <div className="font-semibold">{device.name}</div>
        <div className="text-sm text-muted">
          {roleNames || 'No roles'} · {seen(device)}
        </div>
      </div>
      <Chip tone={device.revokedAt ? 'bad' : device.online ? 'ok' : 'idle'}>
        {device.revokedAt ? 'Revoked' : device.online ? 'Online' : 'Offline'}
      </Chip>
      {!device.revokedAt && (
        <Button size="sm" onClick={onEdit}>
          Edit
        </Button>
      )}
      {device.revokedAt ? (
        <Button
          size="sm"
          busy={remove.isPending}
          onClick={() => remove.mutate()}
        >
          Remove
        </Button>
      ) : (
        <Button
          size="sm"
          variant="danger"
          busy={revoke.isPending}
          onClick={() =>
            confirm(
              `Revoke ${device.name}? It will need a new pairing code.`,
            ) && revoke.mutate()
          }
        >
          Revoke
        </Button>
      )}
    </Card>
  )
}

function StationDialog({
  device,
  roles,
  onClose,
}: {
  device: Device
  roles: Role[]
  onClose: () => void
}) {
  const qc = useQueryClient()
  const [name, setName] = useState(device.name)
  const [selected, setSelected] = useState(device.roleIds)
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PATCH('/api/v1/devices/{id}', {
          params: { path: { id: device.id } },
          body: { name, roleIds: selected },
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.devices })
      onClose()
    },
  })
  return (
    <Modal
      open
      onClose={onClose}
      title="Edit station"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!selected.length || !name.trim()}
            busy={save.isPending}
            onClick={() => save.mutate()}
          >
            Save
          </Button>
        </>
      }
    >
      <Field label="Station name" htmlFor="ename">
        <Input
          id="ename"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <div className="text-[13px] font-medium text-soft">Roles</div>
      <RolePicker roles={roles} selected={selected} onChange={setSelected} />
      <ErrorBox error={save.error} />
    </Modal>
  )
}

function LinkCard({ role, link }: { role: Role; link: RoleLink | null }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [showQr, setShowQr] = useState(false)
  const refresh = () => void qc.invalidateQueries({ queryKey: qk.links })
  const create = useMutation({
    mutationFn: () =>
      unwrap(api.POST('/api/v1/role-links', { body: { roleId: role.id } })),
    onSuccess: () => (
      toast(
        link ? 'Link rotated. The old one no longer works.' : 'Link created',
      ),
      refresh()
    ),
  })
  const revoke = useMutation({
    mutationFn: () =>
      unwrap(
        api.DELETE('/api/v1/role-links/{id}', {
          params: { path: { id: link!.id } },
        }),
      ),
    onSuccess: refresh,
  })
  const qr = useQr(showQr && link ? link.url : null, 320)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link!.url)
      toast('Link copied')
    } catch {
      toast('Copy failed. Select the link and copy it.', 'bad')
    }
  }
  return (
    <Card className="flex flex-col gap-2.5 p-4">
      <div className="flex items-center gap-2 font-semibold">
        <span
          className="size-2.5 rounded-full"
          style={{ background: role.color }}
        />
        {role.name}
      </div>
      {link ? (
        <>
          <div className="break-all font-mono text-[13px] text-muted">
            {link.url.replace(/^https?:\/\//, '')}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={copy}>
              Copy
            </Button>
            <Button size="sm" onClick={() => setShowQr(true)}>
              QR
            </Button>
            <Button
              size="sm"
              busy={create.isPending}
              onClick={() =>
                confirm(
                  `Rotate the ${role.name} link? The old link stops working.`,
                ) && create.mutate()
              }
            >
              Rotate
            </Button>
            <Button
              size="sm"
              variant="ghost"
              busy={revoke.isPending}
              onClick={() => confirm('Turn off this link?') && revoke.mutate()}
            >
              Turn off
            </Button>
          </div>
        </>
      ) : (
        <div>
          <Button
            size="sm"
            busy={create.isPending}
            onClick={() => create.mutate()}
          >
            Create link
          </Button>
        </div>
      )}
      {showQr && link && (
        <Modal
          open
          onClose={() => setShowQr(false)}
          title={`${role.name} link`}
        >
          {qr && (
            <img
              src={qr}
              alt={`QR code for the ${role.name} link`}
              className="mx-auto size-64 rounded-xl"
            />
          )}
          <div className="break-all text-center font-mono text-sm text-muted">
            {link.url}
          </div>
        </Modal>
      )}
    </Card>
  )
}

/** Printable sheet of every active role link (white background). */
export function PrintLinksPage() {
  const roles = useRoles()
  const links = useQuery({
    queryKey: qk.links,
    queryFn: () => unwrap(api.GET('/api/v1/role-links')),
  })
  const settings = useSettings()
  if (links.isLoading || roles.isLoading) return <Loading />
  return (
    <div className="min-h-screen bg-white p-8 text-black">
      <div className="no-print mb-6 flex gap-3">
        <Link
          to="/admin/kiosks"
          className="rounded-[10px] border border-gray-300 px-4 py-2 text-sm font-semibold"
        >
          Back
        </Link>
        <button
          type="button"
          onClick={() => window.print()}
          className="rounded-[10px] bg-black px-4 py-2 text-sm font-semibold text-white"
        >
          Print
        </button>
      </div>
      <h1 className="mb-6 text-2xl font-bold">
        {settings.data?.churchName} · Role checklists
      </h1>
      {links.data?.length === 0 && (
        <p>No role links yet. Create them on the Kiosks & links page.</p>
      )}
      <div className="grid grid-cols-2 gap-8 sm:grid-cols-3">
        {links.data?.map((l) => (
          <PrintCard
            key={l.id}
            link={l}
            name={roles.data?.find((r) => r.id === l.roleId)?.name ?? 'Role'}
          />
        ))}
      </div>
    </div>
  )
}

function PrintCard({ link, name }: { link: RoleLink; name: string }) {
  const qr = useQr(link.url, 360)
  return (
    <div className="flex break-inside-avoid flex-col items-center gap-2 rounded-xl border border-gray-300 p-4 text-center">
      <div className="text-lg font-bold">{name}</div>
      {qr && <img src={qr} alt={`QR code for ${name}`} className="size-44" />}
      <div className="text-xs text-gray-600">
        Scan to open the {name} checklist
      </div>
    </div>
  )
}
