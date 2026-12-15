import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { api, unwrap } from '../api/client'
import { Button, ErrorBox, Field, Input, Loading } from '../components/ui'
import { useMe, useSignedIn } from '../lib/queries'
import { AuthShell } from './AuthShell'

const schema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: z.string().min(8, 'Use at least 8 characters'),
    confirm: z.string(),
  })
  .refine((v) => v.newPassword === v.confirm, {
    path: ['confirm'],
    message: 'Passwords do not match',
  })

export function ChangePasswordPage() {
  const me = useMe()
  const navigate = useNavigate()
  const signedIn = useSignedIn()
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
  })
  const change = useMutation({
    mutationFn: (v: z.infer<typeof schema>) =>
      unwrap(
        api.POST('/api/v1/me/password', {
          body: {
            currentPassword: v.currentPassword,
            newPassword: v.newPassword,
          },
        }),
      ),
    onSuccess: (res) => {
      signedIn(res)
      void navigate({ to: '/admin' })
    },
  })
  if (me.isLoading) return <Loading />
  if (!me.data) {
    void navigate({ to: '/login' })
    return null
  }
  const forced = me.data.user.mustChangePassword
  return (
    <AuthShell
      title={forced ? 'Choose your password' : 'Change password'}
      subtitle={
        forced
          ? 'You signed in with a temporary password. Pick a new one to continue.'
          : undefined
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={form.handleSubmit((v) => change.mutate(v))}
        noValidate
      >
        <Field
          label={forced ? 'Temporary password' : 'Current password'}
          htmlFor="cur"
          error={form.formState.errors.currentPassword?.message}
        >
          <Input
            id="cur"
            type="password"
            autoComplete="current-password"
            {...form.register('currentPassword')}
          />
        </Field>
        <Field
          label="New password"
          htmlFor="new"
          error={form.formState.errors.newPassword?.message}
        >
          <Input
            id="new"
            type="password"
            autoComplete="new-password"
            {...form.register('newPassword')}
          />
        </Field>
        <Field
          label="Confirm new password"
          htmlFor="confirm"
          error={form.formState.errors.confirm?.message}
        >
          <Input
            id="confirm"
            type="password"
            autoComplete="new-password"
            {...form.register('confirm')}
          />
        </Field>
        <ErrorBox error={change.error} />
        <Button type="submit" variant="primary" busy={change.isPending}>
          Save password
        </Button>
      </form>
    </AuthShell>
  )
}
