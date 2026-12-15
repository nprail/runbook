import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Link,
  Outlet,
  useNavigate,
  useRouterState,
} from '@tanstack/react-router'
import { useEffect } from 'react'
import { api, setCsrfToken, unwrap } from '../api/client'
import { useEventStream } from '../api/sse'
import type { RealtimeEvent } from '../api/types'
import { cx, Icon, Loading, type IconName } from '../components/ui'
import { qk, useMe, useServerInfo } from '../lib/queries'

const NAV: { to: string; label: string; icon: IconName; exact?: boolean }[] = [
  { to: '/admin', label: 'Dashboard', icon: 'dashboard', exact: true },
  { to: '/admin/services', label: 'Services', icon: 'services' },
  { to: '/admin/roles', label: 'Roles & checklists', icon: 'roles' },
  { to: '/admin/training', label: 'Training', icon: 'training' },
  { to: '/admin/reports', label: 'Reports', icon: 'reports' },
  { to: '/admin/kiosks', label: 'Kiosks & links', icon: 'kiosks' },
  { to: '/admin/users', label: 'Users', icon: 'users' },
  { to: '/admin/settings', label: 'Settings', icon: 'settings' },
]

/** Map realtime events to the queries they make stale. */
export function invalidateFor(
  qc: ReturnType<typeof useQueryClient>,
  e: RealtimeEvent | 'all',
) {
  const inv = (key: readonly unknown[]) =>
    void qc.invalidateQueries({ queryKey: key })
  if (e === 'all') return void qc.invalidateQueries()
  switch (e.type) {
    case 'run.updated':
      inv(qk.dashboard)
      break
    case 'report.changed':
      inv(['reports'])
      inv(qk.dashboard)
      break
    case 'service.changed':
      inv(qk.services)
      inv(qk.dashboard)
      inv(['recap'])
      break
    case 'template.published':
    case 'roles.changed':
      inv(qk.roles)
      inv(qk.dashboard)
      inv(['template'])
      inv(['tips'])
      break
    case 'station.changed':
      inv(qk.devices)
      break
    case 'training.changed':
      inv(qk.training)
      break
    case 'settings.changed':
      inv(qk.settings)
      inv(qk.serverInfo)
      inv(qk.dashboard)
      break
  }
}

export function AdminLayout() {
  const me = useMe()
  const info = useServerInfo()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const path = useRouterState({ select: (s) => s.location.pathname })
  const reportCount = useQuery({
    queryKey: qk.reports('active'),
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/reports', { params: { query: { status: 'active' } } }),
      ),
    enabled: !!me.data && !me.data.user.mustChangePassword,
  })

  useEffect(() => {
    if (info.data?.setupRequired) void navigate({ to: '/setup' })
    else if (me.data === null) void navigate({ to: '/login' })
    else if (me.data?.user.mustChangePassword)
      void navigate({ to: '/change-password' })
  }, [me.data, info.data, navigate])

  const ready = !!me.data && !me.data.user.mustChangePassword
  useEventStream(
    ready ? '/api/v1/events' : null,
    null,
    (e) => invalidateFor(qc, e),
    () => invalidateFor(qc, 'all'),
  )

  if (!ready) return <Loading />
  const user = me.data!.user
  const signOut = async () => {
    await api.POST('/api/v1/auth/logout')
    setCsrfToken(null)
    qc.setQueryData(qk.me, null)
    void navigate({ to: '/login' })
  }
  const badge = reportCount.data?.counts.active ?? 0

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="no-print flex flex-col gap-5 border-b border-line bg-side p-3 md:sticky md:top-0 md:h-screen md:w-[248px] md:flex-none md:border-r md:border-b-0 md:px-3.5 md:py-5">
        <div className="flex items-center gap-2.5 px-2">
          <div className="flex size-[30px] items-center justify-center rounded-lg bg-accent font-bold text-bg">
            R
          </div>
          <div className="text-[17px] font-bold">Runbook</div>
        </div>
        <div className="mx-1 hidden rounded-[10px] border border-line bg-card px-3 py-2.5 md:block">
          <div className="text-xs text-muted">Campus</div>
          <div className="truncate text-sm font-semibold">
            {info.data?.name ?? 'Runbook'} · Main
          </div>
        </div>
        <nav
          className="flex gap-0.5 overflow-x-auto md:flex-col"
          aria-label="Admin"
        >
          {NAV.map((n) => {
            const active = n.exact
              ? path === n.to || path === `${n.to}/`
              : path.startsWith(n.to)
            return (
              <Link
                key={n.to}
                to={n.to}
                className={cx(
                  'flex min-h-11 flex-none items-center gap-3 whitespace-nowrap rounded-[10px] px-3 text-sm font-medium',
                  active ? 'bg-active text-white' : 'text-soft hover:bg-raised',
                )}
              >
                <Icon name={n.icon} />
                <span className="flex-1">{n.label}</span>
                {n.icon === 'reports' && badge > 0 && (
                  <span className="rounded-full bg-bad px-2 py-px text-xs font-bold text-[#2A0F0F]">
                    {badge}
                  </span>
                )}
              </Link>
            )
          })}
        </nav>
        <div className="mt-auto hidden items-center gap-2.5 border-t border-line px-2 pt-3 md:flex">
          <div className="flex size-[34px] items-center justify-center rounded-full bg-line text-[13px] font-semibold">
            {user.name[0]?.toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{user.name}</div>
            <div className="text-xs text-muted">Admin</div>
          </div>
          <button
            type="button"
            onClick={signOut}
            className="rounded-lg p-2 text-muted hover:bg-raised hover:text-ink"
            aria-label="Sign out"
            title="Sign out"
          >
            <Icon name="logout" />
          </button>
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col gap-6 px-4 py-7 sm:px-[clamp(16px,3vw,40px)]">
        <Outlet />
      </main>
    </div>
  )
}
