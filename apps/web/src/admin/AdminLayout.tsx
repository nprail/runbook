import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Link,
  Outlet,
  useNavigate,
  useRouterState,
} from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { api, setCsrfToken, unwrap } from '../api/client'
import { useEventStream } from '../api/sse'
import type { RealtimeEvent } from '../api/types'
import { ThemeButton } from '../components/ThemeButton'
import { cx, Icon, Loading, type IconName } from '../components/ui'
import { qk, useMe, useServerInfo } from '../lib/queries'

const NAV: { to: string; label: string; icon: IconName; exact?: boolean }[] = [
  { to: '/admin', label: 'Dashboard', icon: 'dashboard', exact: true },
  { to: '/admin/trends', label: 'Trends', icon: 'trends' },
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
    case 'help.changed':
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
  const [menuOpen, setMenuOpen] = useState(false)
  // Close the phone menu whenever the page changes.
  useEffect(() => setMenuOpen(false), [path])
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

  const isActive = (n: (typeof NAV)[number]) =>
    n.exact ? path === n.to || path === `${n.to}/` : path.startsWith(n.to)
  const current = NAV.find(isActive)

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      {/* Phone: a compact bar with a menu button. */}
      <header className="no-print sticky top-0 z-30 border-b border-line bg-side lg:hidden">
        <div className="flex min-h-14 items-center gap-3 px-3">
          <div className="flex size-[30px] flex-none items-center justify-center rounded-lg bg-accent font-bold text-on-accent">
            R
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-bold">
              {current?.label ?? 'Runbook'}
            </div>
            <div className="truncate text-xs text-muted">
              {info.data?.name ?? 'Runbook'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-expanded={menuOpen}
            aria-controls="admin-menu"
            className="relative flex min-h-11 items-center gap-2 rounded-[10px] border border-line bg-raised px-3 text-sm font-semibold"
          >
            <Icon name={menuOpen ? 'x' : 'menu'} size={18} />
            Menu
            {badge > 0 && !menuOpen && (
              <span className="absolute -top-1.5 -right-1.5 rounded-full bg-bad px-1.5 text-[11px] font-bold text-on-accent">
                {badge}
              </span>
            )}
          </button>
        </div>
        {menuOpen && (
          <div
            id="admin-menu"
            className="flex max-h-[calc(100dvh-56px)] flex-col gap-3 overflow-y-auto border-t border-line px-3 pt-2 pb-4"
          >
            <NavLinks isActive={isActive} badge={badge} />
            <Account user={user} onSignOut={signOut} />
          </div>
        )}
      </header>
      {menuOpen && (
        <div
          className="fixed inset-0 z-20 bg-black/50 lg:hidden"
          onClick={() => setMenuOpen(false)}
          aria-hidden
        />
      )}

      {/* Tablet and desktop: sidebar. */}
      <aside className="no-print sticky top-0 hidden h-screen w-[248px] flex-none flex-col gap-5 border-r border-line bg-side px-3.5 py-5 lg:flex">
        <div className="flex items-center gap-2.5 px-2">
          <div className="flex size-[30px] items-center justify-center rounded-lg bg-accent font-bold text-on-accent">
            R
          </div>
          <div className="text-[17px] font-bold">Runbook</div>
        </div>
        <div className="mx-1 rounded-[10px] border border-line bg-card px-3 py-2.5">
          <div className="text-xs text-muted">Campus</div>
          <div className="truncate text-sm font-semibold">
            {info.data?.name ?? 'Runbook'} · Main
          </div>
        </div>
        <NavLinks isActive={isActive} badge={badge} />
        <div className="mt-auto">
          <Account user={user} onSignOut={signOut} />
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col gap-6 px-4 py-5 sm:py-7 sm:px-[clamp(16px,3vw,40px)]">
        <Outlet />
      </main>
    </div>
  )
}

function NavLinks({
  isActive,
  badge,
}: {
  isActive: (n: (typeof NAV)[number]) => boolean
  badge: number
}) {
  return (
    <nav className="flex flex-col gap-0.5" aria-label="Admin">
      {NAV.map((n) => (
        <Link
          key={n.to}
          to={n.to}
          aria-current={isActive(n) ? 'page' : undefined}
          className={cx(
            'flex min-h-11 items-center gap-3 rounded-[10px] px-3 text-sm font-medium whitespace-nowrap',
            isActive(n) ? 'bg-active text-strong' : 'text-soft hover:bg-raised',
          )}
        >
          <Icon name={n.icon} />
          <span className="flex-1">{n.label}</span>
          {n.icon === 'reports' && badge > 0 && (
            <span className="rounded-full bg-bad px-2 py-px text-xs font-bold text-on-accent">
              {badge}
            </span>
          )}
        </Link>
      ))}
    </nav>
  )
}

function Account({
  user,
  onSignOut,
}: {
  user: { name: string }
  onSignOut: () => void
}) {
  return (
    <div className="flex items-center gap-2.5 border-t border-line px-2 pt-3">
      <div className="flex size-[34px] flex-none items-center justify-center rounded-full bg-line text-[13px] font-semibold">
        {user.name[0]?.toUpperCase()}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">{user.name}</div>
        <div className="text-xs text-muted">Admin</div>
      </div>
      <ThemeButton />
      <button
        type="button"
        onClick={onSignOut}
        className="flex min-h-11 min-w-11 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-ink"
        aria-label="Sign out"
        title="Sign out"
      >
        <Icon name="logout" />
      </button>
    </div>
  )
}
