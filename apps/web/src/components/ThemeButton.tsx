import { nextTheme, THEME_LABEL, useThemePref } from '../lib/theme'
import { cx, Icon } from './ui'

/** Cycles this device's appearance: Match device → Light → Dark. */
export function ThemeButton({
  className,
  withLabel,
}: {
  className?: string
  withLabel?: boolean
}) {
  const [pref, setPref] = useThemePref()
  const label = `Appearance: ${THEME_LABEL[pref]}`
  return (
    <button
      type="button"
      onClick={() => setPref(nextTheme(pref))}
      aria-label={`${label}. Tap to change.`}
      title={label}
      className={cx(
        'flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg text-muted hover:bg-raised hover:text-ink',
        withLabel && 'px-3 text-sm font-medium',
        className,
      )}
    >
      <Icon
        name={pref === 'light' ? 'sun' : pref === 'dark' ? 'moon' : 'eye'}
        size={20}
      />
      {withLabel && <span>{THEME_LABEL[pref]}</span>}
    </button>
  )
}
