import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { api, unwrap } from '../api/client'
import { Button, ErrorBox, Field, Input } from '../components/ui'
import { useSignedIn } from '../lib/queries'
import { AuthShell } from './AuthShell'

const schema = z.object({
  email: z.email('Enter your email'),
  password: z.string().min(1, 'Enter your password'),
})

export function LoginPage() {
  const navigate = useNavigate()
  const signedIn = useSignedIn()
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
  })
  const login = useMutation({
    mutationFn: (body: z.infer<typeof schema>) =>
      unwrap(api.POST('/api/v1/auth/login', { body })),
    onSuccess: (me) => {
      signedIn(me)
      void navigate({
        to: me.user.mustChangePassword ? '/change-password' : '/admin',
      })
    },
  })
  return (
    <AuthShell
      title="Sign in"
      subtitle="For leaders and admins. Volunteers use their role link or station."
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={form.handleSubmit((v) => login.mutate(v))}
        noValidate
      >
        <Field
          label="Email"
          htmlFor="email"
          error={form.formState.errors.email?.message}
        >
          <Input
            id="email"
            type="email"
            autoComplete="username"
            {...form.register('email')}
          />
        </Field>
        <Field
          label="Password"
          htmlFor="password"
          error={form.formState.errors.password?.message}
        >
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            {...form.register('password')}
          />
        </Field>
        <ErrorBox error={login.error} />
        <Button type="submit" variant="primary" busy={login.isPending}>
          Sign in
        </Button>
        <p className="text-[12px] text-muted">
          Forgot your password? Another admin can reset it, or run the
          reset-password command on the server.
        </p>
      </form>
    </AuthShell>
  )
}
