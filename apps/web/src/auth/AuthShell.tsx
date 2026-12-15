import type { ReactNode } from 'react'

export function AuthShell({
  title,
  subtitle,
  children,
  wide,
}: {
  title: string
  subtitle?: ReactNode
  children: ReactNode
  wide?: boolean
}) {
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className={wide ? 'w-full max-w-xl' : 'w-full max-w-sm'}>
        <div className="mb-6 flex items-center gap-2.5">
          <div className="flex size-9 items-center justify-center rounded-[10px] bg-accent text-lg font-bold text-on-accent">
            R
          </div>
          <div className="text-lg font-bold">Runbook</div>
        </div>
        <div className="rounded-[16px] border border-line bg-card p-6">
          <h1 className="text-2xl font-bold">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
          <div className="mt-5">{children}</div>
        </div>
      </div>
    </div>
  )
}
