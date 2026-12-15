import { useCallback, useSyncExternalStore } from 'react'

/** Per-device appearance. public/theme.js applies it before first paint. */
export type ThemePref = 'system' | 'light' | 'dark'
export const THEME_KEY = 'runbook.theme'
const listeners = new Set<() => void>()

export function getThemePref(): ThemePref {
  try {
    const p = localStorage.getItem(THEME_KEY)
    return p === 'light' || p === 'dark' ? p : 'system'
  } catch {
    return 'system'
  }
}

export function setThemePref(p: ThemePref) {
  try {
    if (p === 'system') localStorage.removeItem(THEME_KEY)
    else localStorage.setItem(THEME_KEY, p)
  } catch {
    // Private mode: the choice lasts until the page reloads.
  }
  ;(window as { __runbookApplyTheme?: () => void }).__runbookApplyTheme?.()
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  const onStorage = (e: StorageEvent) => e.key === THEME_KEY && l()
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(l)
    window.removeEventListener('storage', onStorage)
  }
}

export function useThemePref(): [ThemePref, (p: ThemePref) => void] {
  const pref = useSyncExternalStore(
    subscribe,
    getThemePref,
    (): ThemePref => 'system',
  )
  return [pref, useCallback((p: ThemePref) => setThemePref(p), [])]
}

const NEXT: Record<ThemePref, ThemePref> = {
  system: 'light',
  light: 'dark',
  dark: 'system',
}
export const nextTheme = (p: ThemePref) => NEXT[p]
export const THEME_LABEL: Record<ThemePref, string> = {
  system: 'Match device',
  light: 'Light',
  dark: 'Dark',
}
