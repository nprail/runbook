import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api, ApiError, setCsrfToken, unwrap } from '../api/client'
import type { User } from '../api/types'

export const qk = {
  serverInfo: ['server-info'] as const,
  me: ['me'] as const,
  settings: ['settings'] as const,
  roles: ['roles'] as const,
  template: (id: string) => ['template', id] as const,
  services: ['services'] as const,
  rules: ['schedule-rules'] as const,
  dashboard: ['dashboard'] as const,
  recap: (id?: string) => ['recap', id ?? 'last'] as const,
  reports: (status: string) => ['reports', status] as const,
  training: ['training'] as const,
  devices: ['devices'] as const,
  links: ['role-links'] as const,
  users: ['users'] as const,
  tips: (roleId: string) => ['tips', roleId] as const,
}

export function useServerInfo() {
  return useQuery({
    queryKey: qk.serverInfo,
    queryFn: () => unwrap(api.GET('/api/v1/server-info')),
    staleTime: 60_000,
  })
}

export function useMe() {
  return useQuery<{ user: User; csrfToken: string } | null>({
    queryKey: qk.me,
    queryFn: async () => {
      try {
        const me = await unwrap(api.GET('/api/v1/me'))
        setCsrfToken(me.csrfToken)
        return me
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null
        throw e
      }
    },
    staleTime: 5 * 60_000,
    retry: false,
  })
}

export function useSignedIn() {
  const qc = useQueryClient()
  return (me: { user: User; csrfToken: string }) => {
    setCsrfToken(me.csrfToken)
    qc.setQueryData(qk.me, me)
    void qc.invalidateQueries({ queryKey: qk.serverInfo })
  }
}

export function useSettings() {
  return useQuery({
    queryKey: qk.settings,
    queryFn: () => unwrap(api.GET('/api/v1/settings')),
  })
}

export function useRoles() {
  return useQuery({
    queryKey: qk.roles,
    queryFn: () => unwrap(api.GET('/api/v1/roles')),
  })
}

/** Applies the church's brand color (Settings → branding) to the accent tokens on every page. */
export function useBranding() {
  const info = useServerInfo()
  const color = info.data?.brandColor
  const name = info.data?.name
  useEffect(() => {
    // styles.css derives the accent tokens from these in both themes.
    const root = document.documentElement.style
    if (color && /^#[0-9a-f]{6}$/i.test(color)) {
      root.setProperty('--brand', color)
      root.setProperty(
        '--brand-on-light',
        `color-mix(in oklab, ${color} 72%, black)`,
      )
    } else {
      root.removeProperty('--brand')
      root.removeProperty('--brand-on-light')
    }
  }, [color])
  useEffect(() => {
    if (name)
      document.title = name === 'Runbook' ? 'Runbook' : `${name} · Runbook`
  }, [name])
}
