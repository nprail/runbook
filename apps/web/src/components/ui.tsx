import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'

export const cx = (...c: (string | false | null | undefined)[]) =>
  c.filter(Boolean).join(' ')

// ---------------------------------------------------------------------------
// Icons (stroke paths from the mockups)
// ---------------------------------------------------------------------------

export const ICONS = {
  menu: 'M4 6h16M4 12h16M4 18h16',
  dashboard: 'M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z',
  services: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  roles:
    'M9 6h11M9 12h11M9 18h11M3.5 6l1.5 1.5L7 5M3.5 12l1.5 1.5L7 11M3.5 18l1.5 1.5L7 17',
  training: 'M4 5h16v14H4zM10 9l5 3-5 3z',
  reports: 'M5 21V4M5 4h12l-2 4 2 4H5',
  kiosks: 'M5 4h14v16H5zM11 17h2',
  users:
    'M16 11a3 3 0 100-6 3 3 0 000 6zM8 12a3 3 0 100-6 3 3 0 000 6zM2 20c0-3 3-5 6-5s6 2 6 5M14 15c3 0 8 1 8 5',
  settings:
    'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  flag: 'M5 21V4M5 4h12l-2 4 2 4H5',
  file: 'M7 3h8l4 4v14H7zM15 3v4h4',
  guide: 'M5 4h14v16H5zM8 9h8M8 13h8M8 17h5',
  video: 'M4 5h16v14H4zM10 9l5 3-5 3z',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 100-8 4 4 0 000 8z',
  plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6L6 18',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11',
  copy: 'M8 8h12v12H8zM4 16V4h12',
  chevron: 'M9 6l6 6-6 6',
  wifiOff:
    'M3 3l18 18M8.5 16.5a5 5 0 017 0M5 13a10 10 0 015.2-2.8M19 13a10 10 0 00-3-2M2 9.5a15 15 0 015-3M22 9.5a15 15 0 00-9.5-4.4M12 20h.01',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  printer: 'M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z',
  refresh: 'M20 11a8 8 0 10-2.3 5.7M20 4v7h-7',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z',
  download: 'M12 4v12M7 11l5 5 5-5M5 20h14',
  help: 'M12 22a10 10 0 100-20 10 10 0 000 20zM9.1 9a3 3 0 015.8 1c0 2-3 3-3 3M12 17h.01',
  bell: 'M6 8a6 6 0 1112 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 003.4 0',
  trends: 'M3 17l6-6 4 4 8-8M14 7h7v7',
  sun: 'M12 16a4 4 0 100-8 4 4 0 000 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z',
} as const
export type IconName = keyof typeof ICONS

export function Icon({
  name,
  size = 20,
  className,
  strokeWidth = 1.8,
}: {
  name: IconName
  size?: number
  className?: string
  strokeWidth?: number
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d={ICONS[name]} />
    </svg>
  )
}

// ---------------------------------------------------------------------------
// Buttons and inputs
// ---------------------------------------------------------------------------

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost'
const BTN: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-on-accent hover:bg-accent-2',
  secondary: 'border border-line bg-raised hover:bg-hover text-ink',
  danger: 'border border-bad-line bg-bad-bg/60 text-bad hover:bg-bad-bg',
  ghost: 'text-soft hover:bg-raised hover:text-ink',
}

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: ButtonVariant
    size?: 'md' | 'sm' | 'lg'
    busy?: boolean
  }
>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    busy,
    className,
    children,
    disabled,
    type = 'button',
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || busy}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm'
          ? 'min-h-9 px-3 text-[13px]'
          : size === 'lg'
            ? 'min-h-14 px-5 text-base'
            : 'min-h-11 px-4 text-sm',
        BTN[variant],
        className,
      )}
      {...rest}
    >
      {busy && <Spinner size={14} />}
      {children}
    </button>
  )
})

const FIELD =
  'w-full rounded-[10px] border border-line bg-raised px-3 text-base text-ink placeholder:text-dim focus:border-accent focus:outline-none'

export const Input = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement>
>(function Input({ className, ...rest }, ref) {
  return (
    <input ref={ref} className={cx(FIELD, 'min-h-11', className)} {...rest} />
  )
})

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className, ...rest }, ref) {
  return (
    <textarea
      ref={ref}
      className={cx(FIELD, 'py-2.5 leading-relaxed', className)}
      {...rest}
    />
  )
})

export const Select = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement>
>(function Select({ className, children, ...rest }, ref) {
  return (
    <select ref={ref} className={cx(FIELD, 'min-h-11', className)} {...rest}>
      {children}
    </select>
  )
})

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
}: {
  label: string
  hint?: ReactNode
  error?: string
  children: ReactNode
  htmlFor?: string
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-[13px] font-medium text-soft">
        {label}
      </label>
      {children}
      {error ? (
        <div className="text-[12px] text-bad">{error}</div>
      ) : hint ? (
        <div className="text-[12px] text-muted">{hint}</div>
      ) : null}
    </div>
  )
}

export function Checkbox({
  checked,
  onChange,
  label,
  id,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: ReactNode
  id?: string
}) {
  const auto = useId()
  return (
    <label
      htmlFor={id ?? auto}
      className="flex min-h-11 cursor-pointer items-center gap-3 text-sm"
    >
      <input
        id={id ?? auto}
        type="checkbox"
        className="size-5 accent-accent"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{label}</span>
    </label>
  )
}

// ---------------------------------------------------------------------------
// Layout pieces
// ---------------------------------------------------------------------------

export function Card({
  className,
  children,
  ...rest
}: {
  className?: string
  children: ReactNode
} & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cx('rounded-[14px] border border-line bg-card', className)}
      {...rest}
    >
      {children}
    </div>
  )
}

export function PageHeader({
  eyebrow,
  title,
  actions,
  live,
}: {
  eyebrow?: ReactNode
  title: ReactNode
  actions?: ReactNode
  live?: boolean
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && (
          <div className="flex items-center gap-2 text-[13px] text-muted">
            {live && <span className="size-2 rounded-full bg-ok" />}
            {eyebrow}
          </div>
        )}
        <h1 className="mt-1 text-[28px] font-bold tracking-[-0.01em]">
          {title}
        </h1>
      </div>
      {actions && <div className="flex flex-wrap gap-2.5">{actions}</div>}
    </header>
  )
}

export type Tone = 'ok' | 'info' | 'warn' | 'bad' | 'idle'
export const TONE: Record<Tone, { chip: string; bar: string; dot: string }> = {
  ok: { chip: 'bg-ok-bg text-ok', bar: 'bg-ok', dot: 'bg-ok' },
  info: {
    chip: 'bg-info-bg text-accent-2',
    bar: 'bg-accent',
    dot: 'bg-accent-2',
  },
  warn: { chip: 'bg-warn-bg text-warn', bar: 'bg-warn', dot: 'bg-warn' },
  bad: { chip: 'bg-bad-bg text-bad', bar: 'bg-bad', dot: 'bg-bad' },
  idle: { chip: 'bg-hover text-soft', bar: 'bg-dim', dot: 'bg-dim' },
}

export function Chip({
  tone = 'idle',
  children,
  className,
}: {
  tone?: Tone
  children: ReactNode
  className?: string
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold',
        TONE[tone].chip,
        className,
      )}
    >
      {children}
    </span>
  )
}

export function ProgressBar({
  pct,
  tone = 'info',
  className,
}: {
  pct: number
  tone?: Tone
  className?: string
}) {
  return (
    <div
      className={cx('h-2 overflow-hidden rounded-full bg-hover', className)}
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className={cx(
          'h-2 rounded-full transition-[width] duration-500',
          TONE[tone].bar,
        )}
        style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
      />
    </div>
  )
}

export function ProgressRing({
  pct,
  size = 56,
  stroke = 6,
  label,
}: {
  pct: number
  size?: number
  stroke?: number
  label?: ReactNode
}) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return (
    <div
      className="relative inline-flex items-center justify-center"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`${pct}% complete`}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={stroke}
          className="fill-none stroke-hover"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={stroke}
          strokeLinecap="round"
          className={cx(
            'fill-none transition-[stroke-dashoffset] duration-500',
            pct >= 100 ? 'stroke-ok' : 'stroke-accent',
          )}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - Math.min(100, pct) / 100)}
        />
      </svg>
      <span className="absolute text-[13px] font-bold">
        {label ?? `${pct}%`}
      </span>
    </div>
  )
}

export function Spinner({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className="animate-spin"
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.25"
        strokeWidth="3"
      />
      <path
        d="M21 12a9 9 0 00-9-9"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 p-6 text-muted" role="status">
      <Spinner /> {label}…
    </div>
  )
}

export function Empty({
  title,
  children,
  action,
}: {
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-[14px] border border-dashed border-line p-6">
      <div className="font-semibold">{title}</div>
      {children && <div className="text-sm text-muted">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null
  return (
    <div
      role="alert"
      className="rounded-[10px] border border-bad-line bg-bad-bg px-3 py-2 text-sm text-bad"
    >
      {error instanceof Error ? error.message : String(error)}
    </div>
  )
}

export function Tabs<T extends string | number>({
  value,
  onChange,
  options,
  size = 'md',
  label,
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: ReactNode; count?: number }[]
  size?: 'md' | 'lg'
  label?: string
}) {
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = o.value === value
        return (
          <button
            key={String(o.value)}
            role="tab"
            type="button"
            aria-selected={on}
            onClick={() => onChange(o.value)}
            className={cx(
              'inline-flex items-center gap-2 rounded-[10px] border font-semibold transition-colors',
              size === 'lg'
                ? 'min-h-14 px-5 text-base'
                : 'min-h-11 px-4 text-sm',
              on
                ? 'border-accent bg-active text-strong'
                : 'border-line bg-card text-soft hover:bg-hover',
            )}
          >
            {o.label}
            {o.count !== undefined && (
              <span
                className={cx(
                  'rounded-full px-2 text-xs',
                  on ? 'bg-accent text-on-accent' : 'bg-hover text-soft',
                )}
              >
                {o.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  variant = 'center',
  wide,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  children: ReactNode
  footer?: ReactNode
  variant?: 'center' | 'sheet'
  wide?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const prev = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    ref.current
      ?.querySelector<HTMLElement>('input,textarea,select,button')
      ?.focus()
    return () => {
      window.removeEventListener('keydown', onKey)
      prev?.focus?.()
    }
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <div
        className="absolute inset-0 bg-black/60"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        className={cx(
          'relative z-10 flex max-h-[92vh] w-full flex-col gap-4 overflow-y-auto border border-line bg-card p-5',
          variant === 'sheet'
            ? 'rounded-t-[20px] sm:max-w-lg sm:rounded-[16px]'
            : cx('m-4 rounded-[16px]', wide ? 'max-w-3xl' : 'max-w-lg'),
        )}
      >
        {variant === 'sheet' && (
          <div className="mx-auto h-1 w-10 rounded-full bg-dim sm:hidden" />
        )}
        <div className="flex items-start justify-between gap-4">
          <h2 className="text-lg font-bold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="-m-2 rounded-lg p-2 text-muted hover:bg-raised hover:text-ink"
            aria-label="Close"
          >
            <Icon name="x" />
          </button>
        </div>
        {children}
        {footer && (
          <div className="flex flex-wrap justify-end gap-2.5">{footer}</div>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

type Toast = { id: number; text: string; tone: 'ok' | 'bad' }
const ToastCtx = createContext<(text: string, tone?: 'ok' | 'bad') => void>(
  () => {},
)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((text: string, tone: 'ok' | 'bad' = 'ok') => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, text, tone }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4"
        aria-live="polite"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cx(
              'rounded-[10px] border px-4 py-2.5 text-sm font-medium shadow-lg',
              t.tone === 'ok'
                ? 'border-line bg-active text-ink'
                : 'border-bad-line bg-bad-bg text-bad',
            )}
          >
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

export const useToast = () => useContext(ToastCtx)
