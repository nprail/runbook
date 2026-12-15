import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, unwrap } from '../api/client'
import type { User } from '../api/types'
import {
  Button,
  Card,
  Chip,
  ErrorBox,
  Field,
  Input,
  Loading,
  Modal,
  PageHeader,
  useToast,
} from '../components/ui'
import { qk, useMe } from '../lib/queries'

/** A readable temporary password: 4 groups of 4 from an unambiguous alphabet. */
export function generateTempPassword(
  rand: (n: number) => number = (n) =>
    crypto.getRandomValues(new Uint32Array(1))[0]! % n,
): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  const groups = Array.from({ length: 4 }, () =>
    Array.from({ length: 4 }, () => alphabet[rand(alphabet.length)]).join(''),
  )
  return groups.join('-')
}

export function UsersPage() {
  const me = useMe()
  const users = useQuery({
    queryKey: qk.users,
    queryFn: () => unwrap(api.GET('/api/v1/users')),
  })
  const [adding, setAdding] = useState(false)
  const [resetting, setResetting] = useState<User | null>(null)

  return (
    <>
      <PageHeader
        eyebrow="Everyone who can sign in here"
        title="Users"
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            Add admin
          </Button>
        }
      />
      <p className="-mt-2 text-sm text-muted">
        Every user is an admin. Volunteers don’t need accounts — they use
        stations and role links.
      </p>
      {users.isLoading ? (
        <Loading />
      ) : (
        <div className="flex flex-col gap-3">
          {users.data?.map((u) => (
            <UserRow
              key={u.id}
              user={u}
              self={u.id === me.data?.user.id}
              onReset={() => setResetting(u)}
            />
          ))}
        </div>
      )}
      {adding && <AddDialog onClose={() => setAdding(false)} />}
      {resetting && (
        <ResetDialog user={resetting} onClose={() => setResetting(null)} />
      )}
    </>
  )
}

function UserRow({
  user,
  self,
  onReset,
}: {
  user: User
  self: boolean
  onReset: () => void
}) {
  const qc = useQueryClient()
  const toast = useToast()
  const refresh = () => void qc.invalidateQueries({ queryKey: qk.users })
  const toggle = useMutation({
    mutationFn: () =>
      unwrap(
        api.PATCH('/api/v1/users/{id}', {
          params: { path: { id: user.id } },
          body: { disabled: !user.disabled },
        }),
      ),
    onSuccess: refresh,
    onError: (e) => toast((e as Error).message, 'bad'),
  })
  const remove = useMutation({
    mutationFn: () =>
      unwrap(
        api.DELETE('/api/v1/users/{id}', { params: { path: { id: user.id } } }),
      ),
    onSuccess: refresh,
    onError: (e) => toast((e as Error).message, 'bad'),
  })
  return (
    <Card className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
      <div className="flex min-w-0 flex-[1_1_16rem] items-center gap-4">
        <div className="grid size-10 flex-none place-items-center rounded-full bg-raised text-sm font-bold text-soft">
          {(user.name.match(/\p{L}[\p{L}'’-]*/gu) ?? [user.name])
            .map((p) => p[0])
            .slice(0, 2)
            .join('')
            .toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-semibold">
            {user.name}{' '}
            {self && (
              <span className="text-sm font-normal text-muted">(you)</span>
            )}
          </div>
          <div className="truncate text-sm text-muted">{user.email}</div>
        </div>
      </div>
      {user.disabled ? (
        <Chip tone="bad">Disabled</Chip>
      ) : user.mustChangePassword ? (
        <Chip tone="warn">Temporary password</Chip>
      ) : (
        <Chip tone="ok">Active</Chip>
      )}
      <Button size="sm" onClick={onReset}>
        Reset password
      </Button>
      {!self && (
        <Button
          size="sm"
          busy={toggle.isPending}
          onClick={() => toggle.mutate()}
        >
          {user.disabled ? 'Enable' : 'Disable'}
        </Button>
      )}
      {!self && (
        <Button
          size="sm"
          variant="danger"
          busy={remove.isPending}
          onClick={() =>
            confirm(`Delete ${user.name}? This cannot be undone.`) &&
            remove.mutate()
          }
        >
          Delete
        </Button>
      )}
    </Card>
  )
}

function TempPasswordNote({ password }: { password: string }) {
  const toast = useToast()
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-raised p-4">
      <div className="text-sm text-soft">
        Temporary password — share it privately. They’ll choose their own at
        first sign-in.
      </div>
      <div className="flex items-center gap-3">
        <code className="font-mono text-lg font-semibold tracking-wider text-accent-2">
          {password}
        </code>
        <Button
          size="sm"
          onClick={() =>
            void navigator.clipboard
              .writeText(password)
              .then(() => toast('Copied'))
          }
        >
          Copy
        </Button>
      </div>
    </div>
  )
}

function AddDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password] = useState(generateTempPassword)
  const add = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/api/v1/users', {
          body: {
            name: name.trim(),
            email: email.trim(),
            tempPassword: password,
          },
        }),
      ),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.users }),
  })
  return (
    <Modal
      open
      onClose={onClose}
      title={add.data ? `${add.data.name} added` : 'Add an admin'}
      footer={
        add.data ? (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!name.trim() || !email.includes('@')}
              busy={add.isPending}
              onClick={() => add.mutate()}
            >
              Add admin
            </Button>
          </>
        )
      }
    >
      {add.data ? (
        <TempPasswordNote password={password} />
      ) : (
        <>
          <Field label="Name" htmlFor="uname">
            <Input
              id="uname"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </Field>
          <Field label="Email" htmlFor="uemail">
            <Input
              id="uemail"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <ErrorBox error={add.error} />
        </>
      )}
    </Modal>
  )
}

function ResetDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const qc = useQueryClient()
  const [password] = useState(generateTempPassword)
  const reset = useMutation({
    mutationFn: () =>
      unwrap(
        api.PATCH('/api/v1/users/{id}', {
          params: { path: { id: user.id } },
          body: { tempPassword: password },
        }),
      ),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.users }),
  })
  return (
    <Modal
      open
      onClose={onClose}
      title={`Reset password for ${user.name}`}
      footer={
        reset.data ? (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button
              variant="primary"
              busy={reset.isPending}
              onClick={() => reset.mutate()}
            >
              Reset password
            </Button>
          </>
        )
      }
    >
      {reset.data ? (
        <TempPasswordNote password={password} />
      ) : (
        <p className="text-sm text-soft">
          This signs {user.name} out everywhere and gives them a temporary
          password to change at next sign-in.
        </p>
      )}
      <ErrorBox error={reset.error} />
    </Modal>
  )
}
