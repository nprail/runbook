import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, unwrap } from '../api/client'
import {
  Button,
  Card,
  Checkbox,
  ErrorBox,
  Icon,
  useToast,
} from '../components/ui'

export type PushSupport =
  'ok' | 'insecure' | 'ios-home-screen' | 'unsupported' | 'denied'

interface Env {
  isSecureContext: boolean
  userAgent: string
  maxTouchPoints: number
  standalone: boolean
  hasServiceWorker: boolean
  hasPushManager: boolean
  hasNotification: boolean
  permission: NotificationPermission | null
}

function currentEnv(): Env {
  return {
    isSecureContext: window.isSecureContext,
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    standalone:
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as { standalone?: boolean }).standalone === true,
    hasServiceWorker: 'serviceWorker' in navigator,
    hasPushManager: 'PushManager' in window,
    hasNotification: 'Notification' in window,
    permission: 'Notification' in window ? Notification.permission : null,
  }
}

const isAppleMobile = (e: Env) =>
  /iPhone|iPad|iPod/.test(e.userAgent) ||
  (/Macintosh/.test(e.userAgent) && e.maxTouchPoints > 1)

/** Can this device get push notifications, and if not, why not? */
export function pushSupport(e: Env = currentEnv()): PushSupport {
  if (!e.isSecureContext) return 'insecure'
  // iOS only offers push to web apps opened from the Home Screen.
  if (isAppleMobile(e) && !e.standalone) return 'ios-home-screen'
  if (!e.hasServiceWorker || !e.hasPushManager || !e.hasNotification)
    return 'unsupported'
  if (e.permission === 'denied') return 'denied'
  return 'ok'
}

export const SUPPORT_TEXT: Record<Exclude<PushSupport, 'ok'>, string> = {
  insecure:
    'Notifications only work over a secure https:// address. Open Runbook at its https address to turn them on here.',
  'ios-home-screen':
    'On iPhone and iPad, add Runbook to your Home Screen first: tap Share, then “Add to Home Screen”. Open it from there and come back to this page.',
  unsupported: 'This browser can’t show notifications from websites.',
  denied:
    'Notifications are blocked for Runbook in this browser. Allow them in the browser’s site settings, then reload this page.',
}

/** A short name for this device, so leaders can tell their phone from their laptop. */
export function deviceLabel(ua: string): string {
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua)))
    return 'iPad'
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android'
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser'
  const os = /Mac OS X/.test(ua)
    ? 'Mac'
    : /Windows/.test(ua)
      ? 'Windows'
      : /Linux/.test(ua)
        ? 'Linux'
        : 'computer'
  return `${browser} on ${os}`
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4)
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

async function registration() {
  const reg =
    (await navigator.serviceWorker.getRegistration('/')) ??
    (await navigator.serviceWorker.register('/sw.js'))
  await navigator.serviceWorker.ready
  return reg
}

type Prefs = { help: boolean; report: boolean; behind: boolean }
const ALL_ON: Prefs = { help: true, report: true, behind: true }
const PREFS: { key: keyof Prefs; label: string }[] = [
  { key: 'help', label: 'A volunteer taps “Need help”' },
  { key: 'report', label: 'A new problem report' },
  { key: 'behind', label: 'A role is behind or hasn’t started' },
]

/** Settings → Notifications on this device (web push). */
export function NotificationsCard() {
  const support = pushSupport()
  const toast = useToast()
  const qc = useQueryClient()
  const key = ['push-device']
  const device = useQuery({
    queryKey: key,
    enabled: support === 'ok',
    queryFn: async () => {
      const reg = await registration()
      const sub = await reg.pushManager.getSubscription()
      if (!sub) return null
      const res = await unwrap(
        api.POST('/api/v1/push/subscriptions/lookup', {
          body: { endpoint: sub.endpoint },
        }),
      )
      return res.device ? { sub, prefs: res.device.prefs } : null
    },
  })

  const save = async (sub: PushSubscription, prefs: Prefs) => {
    const json = sub.toJSON() as {
      endpoint: string
      keys: { p256dh: string; auth: string }
    }
    await unwrap(
      api.POST('/api/v1/push/subscriptions', {
        body: {
          subscription: { endpoint: json.endpoint, keys: json.keys },
          prefs,
          label: deviceLabel(navigator.userAgent),
        },
      }),
    )
  }
  const turnOn = useMutation({
    mutationFn: async () => {
      if ((await Notification.requestPermission()) !== 'granted')
        throw new Error(
          'Notifications weren’t allowed. Allow them for this site to turn them on.',
        )
      const { publicKey } = await unwrap(api.GET('/api/v1/push/config'))
      const reg = await registration()
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBytes(publicKey),
        }))
      await save(sub, ALL_ON)
    },
    onSuccess: () => {
      toast('Notifications are on for this device')
      void qc.invalidateQueries({ queryKey: key })
    },
  })
  const update = useMutation({
    mutationFn: (prefs: Prefs) => save(device.data!.sub, prefs),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
  })
  const turnOff = useMutation({
    mutationFn: async () => {
      const sub = device.data!.sub
      await unwrap(
        api.POST('/api/v1/push/subscriptions/remove', {
          body: { endpoint: sub.endpoint },
        }),
      )
      await sub.unsubscribe()
    },
    onSuccess: () => {
      toast('Notifications are off for this device')
      void qc.invalidateQueries({ queryKey: key })
    },
  })
  const test = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/api/v1/push/test', {
          body: { endpoint: device.data!.sub.endpoint },
        }),
      ),
    onSuccess: (r) =>
      toast(
        r.delivered
          ? 'Test sent. It should appear in a few seconds.'
          : 'The test couldn’t be delivered. Try turning notifications off and on.',
        r.delivered ? 'ok' : 'bad',
      ),
  })

  const on = !!device.data
  return (
    <Card className="flex flex-col gap-4 p-5">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Icon name="bell" size={18} /> Notifications on this device
        </h2>
        <p className="text-sm text-muted">
          Get a notification on this phone or computer when someone needs you,
          even when Runbook isn’t open. Each leader turns this on for their own
          devices.
        </p>
      </div>
      {support !== 'ok' ? (
        <div className="rounded-[10px] border border-line bg-raised p-3 text-sm leading-relaxed text-soft">
          {SUPPORT_TEXT[support]}
        </div>
      ) : on ? (
        <>
          <fieldset className="flex flex-col">
            <legend className="mb-1 text-[13px] font-medium text-soft">
              Tell me when…
            </legend>
            {PREFS.map((p) => (
              <Checkbox
                key={p.key}
                label={p.label}
                checked={device.data!.prefs[p.key]}
                onChange={(v) =>
                  update.mutate({ ...device.data!.prefs, [p.key]: v })
                }
              />
            ))}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button busy={test.isPending} onClick={() => test.mutate()}>
              Send a test
            </Button>
            <Button
              variant="ghost"
              busy={turnOff.isPending}
              onClick={() => turnOff.mutate()}
            >
              Turn off on this device
            </Button>
          </div>
        </>
      ) : (
        <div>
          <Button
            variant="primary"
            busy={turnOn.isPending || device.isLoading}
            onClick={() => turnOn.mutate()}
          >
            <Icon name="bell" size={18} /> Turn on notifications
          </Button>
        </div>
      )}
      <ErrorBox
        error={turnOn.error ?? update.error ?? turnOff.error ?? device.error}
      />
      <p className="text-xs leading-relaxed text-dim">
        Runbook sends these itself, with no account anywhere else. Like every
        website, delivery passes through your browser maker’s push service
        (Apple, Google or Mozilla), which only sees encrypted messages.
      </p>
    </Card>
  )
}
