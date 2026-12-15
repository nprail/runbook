import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  api,
  ApiError,
  runnerClient,
  unwrap,
  type RunnerCredential,
} from '../api/client'
import { ThemeButton } from '../components/ThemeButton'
import { AuthShell } from '../auth/AuthShell'
import {
  Button,
  cx,
  ErrorBox,
  Field,
  Icon,
  Input,
  Loading,
} from '../components/ui'
import { useMe } from '../lib/queries'
import { RunnerView } from './RunnerView'

const TOKEN_KEY = 'runbook.stationToken'
const LAST_ROLE_KEY = 'runbook.stationLastRole'

/** "k7qm 4xd2" → "K7QM4XD2" */
export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

function useStation(cred: RunnerCredential | null) {
  const client = useMemo(() => (cred ? runnerClient(cred) : null), [cred])
  return useQuery({
    queryKey: ['station', cred?.kind === 'link' ? cred.slug : cred?.kind],
    enabled: !!client,
    queryFn: () => unwrap(client!.GET('/api/v1/runner/stations/me')),
    retry: (n, e) =>
      !(
        e instanceof ApiError &&
        (e.status === 401 || e.status === 403 || e.status === 404)
      ) && n < 3,
  })
}

function RoleSwitcher({
  roles,
  value,
  onChange,
}: {
  roles: { id: string; name: string; color: string }[]
  value: string
  onChange: (id: string) => void
}) {
  if (roles.length < 2) return null
  return (
    <div role="tablist" aria-label="Role" className="flex flex-wrap gap-2">
      {roles.map((r) => {
        const on = r.id === value
        return (
          <button
            key={r.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(r.id)}
            className={cx(
              'flex min-h-12 items-center gap-2 rounded-xl border px-4 text-sm font-semibold',
              on
                ? 'border-accent bg-accent text-on-accent'
                : 'border-line bg-card text-soft hover:bg-hover',
            )}
          >
            <span
              className="size-2.5 rounded-full ring-2 ring-bg/40"
              style={{ background: r.color }}
            />
            {r.name}
          </button>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Phone: /r/:slug
// ---------------------------------------------------------------------------

export function PhonePage() {
  const { slug } = useParams({ strict: false }) as { slug: string }
  const cred = useMemo<RunnerCredential>(() => ({ kind: 'link', slug }), [slug])
  const station = useStation(cred)
  if (station.isLoading) return <Loading label="Opening checklist" />
  if (station.error || !station.data?.roles[0]) {
    return (
      <AuthShell
        title="This link doesn’t work"
        subtitle="It may have been turned off or replaced. Ask your team leader for the current link."
      >
        <ErrorBox error={station.error} />
      </AuthShell>
    )
  }
  return (
    <div className="min-h-dvh bg-bg">
      <RunnerView
        cred={cred}
        roleId={station.data.roles[0].id}
        layout="phone"
        header={
          <div className="-mt-2 flex justify-end">
            <ThemeButton withLabel />
          </div>
        }
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Station (kiosk browser): /station
// ---------------------------------------------------------------------------

export function StationPage() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY))
  if (!token)
    return (
      <PairScreen
        onPaired={(t) => (localStorage.setItem(TOKEN_KEY, t), setToken(t))}
      />
    )
  return (
    <PairedStation
      token={token}
      onUnpaired={() => {
        localStorage.removeItem(TOKEN_KEY)
        localStorage.removeItem(LAST_ROLE_KEY)
        setToken(null)
      }}
    />
  )
}

function PairScreen({ onPaired }: { onPaired: (token: string) => void }) {
  const [code, setCode] = useState('')
  const pair = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/api/v1/devices/pair', {
          body: { code: normalizeCode(code) },
        }),
      ),
    onSuccess: (r) => onPaired(r.token),
  })
  return (
    <AuthShell
      title="Pair this station"
      subtitle="Enter the pairing code from Kiosks & links in the admin."
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          pair.mutate()
        }}
      >
        <Field label="Pairing code" htmlFor="code">
          <Input
            id="code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="K7QM 4XD2"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="font-mono text-2xl tracking-[0.15em]"
            autoFocus
          />
        </Field>
        <ErrorBox error={pair.error} />
        <Button
          type="submit"
          variant="primary"
          size="lg"
          disabled={normalizeCode(code).length < 8}
          busy={pair.isPending}
        >
          Pair station
        </Button>
      </form>
    </AuthShell>
  )
}

function PairedStation({
  token,
  onUnpaired,
}: {
  token: string
  onUnpaired: () => void
}) {
  const cred = useMemo<RunnerCredential>(
    () => ({ kind: 'device', token }),
    [token],
  )
  const client = useMemo(() => runnerClient(cred), [cred])
  const station = useStation(cred)
  const qc = useQueryClient()
  const [roleId, setRoleId] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)

  useEffect(() => {
    if (station.error instanceof ApiError && station.error.status === 401)
      onUnpaired()
  }, [station.error, onUnpaired])

  const roles = station.data?.roles
  // Pick the remembered role (device first, then the server's lastRoleId), else the switcher.
  useEffect(() => {
    if (!roles) return
    if (roleId && roles.some((r) => r.id === roleId)) return
    const local = localStorage.getItem(LAST_ROLE_KEY)
    const pick =
      [local, station.data?.lastRoleId].find(
        (id) => id && roles.some((r) => r.id === id),
      ) ?? (roles.length === 1 ? roles[0]!.id : null)
    setRoleId(pick)
    setPicking(!pick)
  }, [roles, roleId, station.data?.lastRoleId])

  const choose = (id: string) => {
    setRoleId(id)
    setPicking(false)
    localStorage.setItem(LAST_ROLE_KEY, id)
    void client.PUT('/api/v1/runner/stations/me/last-role', {
      body: { roleId: id },
    })
  }

  // Idle reset (spec 4.1): after N idle minutes a multi-role station returns
  // to its role picker; a single-role station goes back to its checklist home
  // (the phase with work left, nothing selected, dialogs closed).
  const idleMin = station.data?.idleResetMin ?? 10
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [homeKey, setHomeKey] = useState(0)
  const multi = (roles?.length ?? 0) > 1
  const poke = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      if (multi) setPicking(true)
      else setHomeKey((k) => k + 1)
      void qc.invalidateQueries({ queryKey: ['runner'] })
    }, idleMin * 60_000)
  }, [idleMin, multi, qc])
  useEffect(() => {
    poke()
    window.addEventListener('pointerdown', poke)
    return () => {
      window.removeEventListener('pointerdown', poke)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [poke])

  if (station.isLoading) return <Loading label="Opening station" />
  if (station.error) {
    return (
      <AuthShell
        title="Station unavailable"
        subtitle="The server could not be reached, or this station was revoked."
      >
        <ErrorBox error={station.error} />
        <div className="flex gap-2">
          <Button onClick={() => void station.refetch()}>Try again</Button>
          <Button variant="ghost" onClick={onUnpaired}>
            Pair again
          </Button>
        </div>
      </AuthShell>
    )
  }
  const data = station.data!
  if (!data.roles.length) {
    return (
      <AuthShell
        title={data.name}
        subtitle="This station has no roles. Assign some in Kiosks & links."
      >
        {null}
      </AuthShell>
    )
  }
  if (picking || !roleId) {
    return (
      <div className="mx-auto flex min-h-dvh max-w-3xl flex-col justify-center gap-6 p-6">
        <div>
          <div className="text-sm text-muted">
            {data.churchName} · {data.name}
          </div>
          <h1 className="text-3xl font-bold tracking-tight">
            Which role are you serving?
          </h1>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {data.roles.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => choose(r.id)}
              className="flex min-h-24 items-center gap-4 rounded-2xl border border-line bg-card p-5 text-left text-xl font-semibold hover:bg-hover"
            >
              <span
                className="grid size-12 place-items-center rounded-xl text-lg font-bold text-on-role"
                style={{ background: r.color }}
              >
                {r.name[0]}
              </span>
              {r.name}
            </button>
          ))}
        </div>
      </div>
    )
  }
  return (
    <div className="min-h-dvh bg-bg">
      <RunnerView
        key={homeKey}
        cred={cred}
        roleId={roleId}
        layout="station"
        onActivity={poke}
        header={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <RoleSwitcher roles={data.roles} value={roleId} onChange={choose} />
            <span className="flex items-center gap-2 text-sm text-muted">
              <Icon name="kiosks" size={16} /> {data.name}
              <ThemeButton />
            </span>
          </div>
        }
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Admin preview: /admin/preview/:roleId
// ---------------------------------------------------------------------------

export function PreviewPage() {
  const { roleId } = useParams({ strict: false }) as { roleId: string }
  const me = useMe()
  const cred = useMemo<RunnerCredential>(() => ({ kind: 'admin' }), [])
  if (!me.data) return <Loading />
  return (
    <div className="-mx-2 -my-3">
      <RunnerView
        cred={cred}
        roleId={roleId}
        layout="station"
        header={
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-info-bg px-4 py-3 text-sm text-soft">
            <span>
              <Icon name="eye" size={16} className="mr-1.5 inline" />
              You’re viewing this role’s checklist as an admin. Checks you make
              here count.
            </span>
            <Link to="/admin" className="font-semibold text-accent-2 underline">
              Back to dashboard
            </Link>
          </div>
        }
      />
    </div>
  )
}
