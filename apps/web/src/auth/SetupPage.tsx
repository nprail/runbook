import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { time } from '@runbook/contract'
import { api, unwrap } from '../api/client'
import {
  Button,
  ErrorBox,
  Field,
  Input,
  Loading,
  Select,
} from '../components/ui'
import { useServerInfo, useSignedIn } from '../lib/queries'
import { AuthShell } from './AuthShell'

const schema = z
  .object({
    churchName: z.string().min(1, 'Enter a name'),
    timezone: z.string().refine(time.isValidTimeZone, 'Choose a timezone'),
    publicUrl: z.url('Enter the full URL, like https://runbook.example.org'),
    name: z.string().min(1, 'Enter your name'),
    email: z.email('Enter an email'),
    password: z.string().min(8, 'Use at least 8 characters'),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, {
    path: ['confirm'],
    message: 'Passwords do not match',
  })

const zones = (() => {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return ['UTC']
  }
})()

export function SetupPage() {
  const info = useServerInfo()
  const navigate = useNavigate()
  const signedIn = useSignedIn()
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      publicUrl: window.location.origin,
    },
  })
  const setup = useMutation({
    mutationFn: (v: z.infer<typeof schema>) =>
      unwrap(
        api.POST('/api/v1/setup', {
          body: {
            churchName: v.churchName,
            timezone: v.timezone,
            publicUrl: v.publicUrl,
            admin: { name: v.name, email: v.email, password: v.password },
          },
        }),
      ),
    onSuccess: (me) => {
      signedIn(me)
      void navigate({ to: '/admin' })
    },
  })
  useEffect(() => {
    if (info.data && !info.data.setupRequired) void navigate({ to: '/login' })
  }, [info.data, navigate])
  if (info.isLoading) return <Loading />
  const e = form.formState.errors
  return (
    <AuthShell
      wide
      title="Set up Runbook"
      subtitle="One-time setup. Everything here can be changed later in Settings."
    >
      <form
        className="flex flex-col gap-5"
        onSubmit={form.handleSubmit((v) => setup.mutate(v))}
        noValidate
      >
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-3 text-sm font-semibold text-muted">
            Your church
          </legend>
          <Field
            label="Church or team name"
            htmlFor="churchName"
            error={e.churchName?.message}
          >
            <Input
              id="churchName"
              placeholder="Grace Church Media"
              {...form.register('churchName')}
            />
          </Field>
          <Field
            label="Timezone"
            htmlFor="timezone"
            error={e.timezone?.message}
            hint="Only used to know what time it is now. Service times are never converted."
          >
            <Select id="timezone" {...form.register('timezone')}>
              {zones.map((z) => (
                <option key={z}>{z}</option>
              ))}
            </Select>
          </Field>
          <Field
            label="Public URL"
            htmlFor="publicUrl"
            error={e.publicUrl?.message}
            hint="The address volunteers and iPads use. Used in role links and QR codes."
          >
            <Input id="publicUrl" {...form.register('publicUrl')} />
          </Field>
        </fieldset>
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-3 text-sm font-semibold text-muted">
            First admin
          </legend>
          <Field label="Your name" htmlFor="name" error={e.name?.message}>
            <Input id="name" autoComplete="name" {...form.register('name')} />
          </Field>
          <Field label="Email (login)" htmlFor="email" error={e.email?.message}>
            <Input
              id="email"
              type="email"
              autoComplete="username"
              {...form.register('email')}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Password"
              htmlFor="password"
              error={e.password?.message}
            >
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                {...form.register('password')}
              />
            </Field>
            <Field label="Confirm" htmlFor="confirm" error={e.confirm?.message}>
              <Input
                id="confirm"
                type="password"
                autoComplete="new-password"
                {...form.register('confirm')}
              />
            </Field>
          </div>
        </fieldset>
        <ErrorBox error={setup.error} />
        <Button type="submit" variant="primary" busy={setup.isPending}>
          Finish setup
        </Button>
      </form>
    </AuthShell>
  )
}
