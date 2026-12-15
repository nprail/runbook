import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api, rawFetch, unwrap } from '../api/client'
import type { Settings } from '../api/types'
import {
  Button,
  Card,
  ErrorBox,
  Field,
  Icon,
  Input,
  Loading,
  PageHeader,
  Select,
  useToast,
} from '../components/ui'
import { qk, useSettings } from '../lib/queries'
import { NotificationsCard } from './NotificationsCard'

type NumKey = {
  [K in keyof Settings]: Settings[K] extends number ? K : never
}[keyof Settings]

const SECTIONS: {
  title: string
  fields: { key: NumKey; label: string; hint: string; unit: string }[]
}[] = [
  {
    title: 'Services',
    fields: [
      {
        key: 'defaultServiceLengthMin',
        label: 'Default service length',
        hint: 'Used when a service has no end time.',
        unit: 'min',
      },
      {
        key: 'createAheadDays',
        label: 'Create recurring services ahead',
        hint: 'How far ahead schedule rules create services.',
        unit: 'days',
      },
      {
        key: 'autoCloseAfterMin',
        label: 'Auto-close after the end',
        hint: '0 closes at the end time.',
        unit: 'min',
      },
      {
        key: 'reopenWindowHours',
        label: 'Reopen window',
        hint: 'How long a reopened service stays open.',
        unit: 'hours',
      },
      {
        key: 'runnerWindowBeforeHours',
        label: 'Show a service this early',
        hint: 'Stations switch to the next service this long before it starts.',
        unit: 'hours',
      },
      {
        key: 'runnerWindowAfterHours',
        label: 'Keep showing it after',
        hint: 'Stations keep the service this long after it ends.',
        unit: 'hours',
      },
    ],
  },
  {
    title: 'Kiosks and attention',
    fields: [
      {
        key: 'kioskIdleResetMin',
        label: 'Station idle reset',
        hint: 'Return a station to its role picker after this long untouched.',
        unit: 'min',
      },
      {
        key: 'pairingCodeExpiryMin',
        label: 'Pairing codes expire after',
        hint: '',
        unit: 'min',
      },
      {
        key: 'noActivityWarningMin',
        label: 'Warn when a role hasn’t started',
        hint: 'Minutes before the start. 0 turns it off.',
        unit: 'min',
      },
    ],
  },
  {
    title: 'Security and uploads',
    fields: [
      {
        key: 'sessionLengthDays',
        label: 'Admin sessions last',
        hint: '',
        unit: 'days',
      },
      {
        key: 'maxPhotoMb',
        label: 'Largest report photo',
        hint: 'Photos are resized and their location data removed.',
        unit: 'MB',
      },
      {
        key: 'maxFileMb',
        label: 'Largest training file',
        hint: '',
        unit: 'MB',
      },
      {
        key: 'linkUploadQuotaMb',
        label: 'Upload allowance per role link',
        hint: 'Rotating a link resets it.',
        unit: 'MB',
      },
    ],
  },
]

const timeZones = (() => {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return [
      'America/New_York',
      'America/Chicago',
      'America/Denver',
      'America/Los_Angeles',
      'UTC',
    ]
  }
})()

export function SettingsPage() {
  const settings = useSettings()
  const qc = useQueryClient()
  const toast = useToast()
  const [form, setForm] = useState<Settings | null>(null)
  useEffect(() => {
    if (settings.data) setForm(settings.data)
  }, [settings.data])
  const save = useMutation({
    mutationFn: (body: Settings) =>
      unwrap(api.PATCH('/api/v1/settings', { body })),
    onSuccess: (s) => {
      qc.setQueryData(qk.settings, s)
      void qc.invalidateQueries({ queryKey: qk.serverInfo })
      toast('Settings saved')
    },
  })
  if (!form) return <Loading />
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) =>
    setForm({ ...form, [k]: v })
  const dirty = JSON.stringify(form) !== JSON.stringify(settings.data)

  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate(form)
      }}
    >
      <PageHeader
        eyebrow="Church-wide"
        title="Settings"
        actions={
          <Button
            type="submit"
            variant="primary"
            disabled={!dirty}
            busy={save.isPending}
          >
            Save changes
          </Button>
        }
      />
      <ErrorBox error={save.error} />
      <Card className="flex flex-col gap-4 p-5">
        <h2 className="text-base font-semibold">General</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Church name" htmlFor="church">
            <Input
              id="church"
              value={form.churchName}
              onChange={(e) => set('churchName', e.target.value)}
            />
          </Field>
          <Field
            label="Time zone"
            htmlFor="tz"
            hint="Service times are always shown in this zone."
          >
            <Select
              id="tz"
              value={form.timezone}
              onChange={(e) => set('timezone', e.target.value)}
            >
              {timeZones.map((z) => (
                <option key={z}>{z}</option>
              ))}
            </Select>
          </Field>
          <Field
            label="Public address"
            htmlFor="purl"
            hint="Used in role links, QR codes and station pairing."
          >
            <Input
              id="purl"
              type="url"
              value={form.publicUrl}
              onChange={(e) => set('publicUrl', e.target.value)}
            />
          </Field>
          <Field label="Accent color" htmlFor="brand">
            <div className="flex items-center gap-3">
              <input
                id="brand"
                type="color"
                value={form.brandColor}
                onChange={(e) =>
                  set('brandColor', e.target.value.toUpperCase())
                }
                className="h-11 w-14 rounded-lg border border-line bg-card"
              />
              <span className="font-mono text-sm text-muted">
                {form.brandColor}
              </span>
            </div>
          </Field>
        </div>
      </Card>
      {SECTIONS.map((s) => (
        <Card key={s.title} className="flex flex-col gap-4 p-5">
          <h2 className="text-base font-semibold">{s.title}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {s.fields.map((f) => (
              <Field
                key={f.key}
                label={f.label}
                htmlFor={f.key}
                hint={f.hint || undefined}
              >
                <div className="flex items-center gap-2">
                  <Input
                    id={f.key}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    className="max-w-32"
                    value={form[f.key]}
                    onChange={(e) => set(f.key, Number(e.target.value))}
                  />
                  <span className="text-sm text-muted">{f.unit}</span>
                </div>
              </Field>
            ))}
          </div>
        </Card>
      ))}
      <NotificationsCard />
      <ExportCard />
    </form>
  )
}

const DATASETS = [
  'services',
  'runs',
  'reports',
  'roles',
  'tips',
  'training',
] as const

function ExportCard() {
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const download = async (format: 'json' | 'csv', dataset: string) => {
    setBusy(`${format}-${dataset}`)
    try {
      const res = await rawFetch(
        `/api/v1/export?format=${format}&dataset=${dataset}`,
      )
      const blob = await res.blob()
      const name =
        /filename="?([^";]+)"?/.exec(
          res.headers.get('content-disposition') ?? '',
        )?.[1] ?? `runbook-${dataset}.${format}`
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = name
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    } catch (e) {
      toast((e as Error).message, 'bad')
    } finally {
      setBusy(null)
    }
  }
  return (
    <Card className="flex flex-col gap-4 p-5">
      <div>
        <h2 className="text-base font-semibold">Export</h2>
        <p className="text-sm text-muted">
          Your data is yours. Download everything as JSON, or one dataset as CSV
          for a spreadsheet.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="primary"
          busy={busy === 'json-all'}
          onClick={() => void download('json', 'all')}
        >
          <Icon name="download" size={18} /> Everything (JSON)
        </Button>
        {DATASETS.map((d) => (
          <Button
            key={d}
            type="button"
            busy={busy === `csv-${d}`}
            onClick={() => void download('csv', d)}
          >
            {d[0]!.toUpperCase() + d.slice(1)} (CSV)
          </Button>
        ))}
      </div>
    </Card>
  )
}
