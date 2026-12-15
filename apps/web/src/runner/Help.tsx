import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { runnerClient, unwrap } from '../api/client'
import type { RunnerCurrent, RunnerItem } from '../api/types'
import { Button, cx, Icon, Modal, Textarea, useToast } from '../components/ui'

type Client = ReturnType<typeof runnerClient>
type Help = NonNullable<RunnerCurrent['help']>

/** What the volunteer sees once they've asked for help. */
export function helpStatusText(help: Help): string {
  if (help.status === 'acknowledged')
    return `${help.acknowledgedBy ?? 'A leader'} is on the way.`
  return 'A leader has been told. Help is coming.'
}

/**
 * "Need help" (spec 4.3): one tap tells the leaders, with an optional step and
 * message. While it's open the volunteer sees who's coming and can cancel.
 */
export function HelpBar({
  client,
  runId,
  help,
  selected,
  large,
  onChanged,
}: {
  client: Client
  runId: string
  help: Help | null
  /** The step open on screen, offered as what the help is about. */
  selected: RunnerItem | null
  large: boolean
  onChanged: () => void
}) {
  const toast = useToast()
  const [asking, setAsking] = useState(false)
  const cancel = useMutation({
    mutationFn: () =>
      unwrap(
        client.POST('/api/v1/runner/help/{id}/cancel', {
          params: { path: { id: help!.id } },
        }),
      ),
    onSuccess: () => {
      toast('Glad it’s sorted')
      onChanged()
    },
    onError: (e) => toast(`Not sent: ${(e as Error).message}`, 'bad'),
  })

  if (help)
    return (
      <div
        role="status"
        className={cx(
          'flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3',
          help.status === 'acknowledged'
            ? 'border-ok/40 bg-ok-bg text-ok'
            : 'border-warn/40 bg-warn-bg text-warn',
        )}
      >
        <Icon name="help" size={22} />
        <div className="min-w-0 flex-[1_1_12rem]">
          <div className="font-semibold">{helpStatusText(help)}</div>
          {help.itemTitle && (
            <div className="text-sm opacity-80">About: {help.itemTitle}</div>
          )}
        </div>
        <Button
          size={large ? 'md' : 'sm'}
          busy={cancel.isPending}
          onClick={() => cancel.mutate()}
        >
          I’m OK now
        </Button>
      </div>
    )

  return (
    <>
      <Button
        size={large ? 'lg' : 'md'}
        className="self-start"
        onClick={() => setAsking(true)}
      >
        <Icon name="help" size={20} /> Need help
      </Button>
      {asking && (
        <HelpSheet
          client={client}
          runId={runId}
          item={selected}
          onClose={() => setAsking(false)}
          onSent={onChanged}
        />
      )}
    </>
  )
}

export function HelpSheet({
  client,
  runId,
  item,
  onClose,
  onSent,
}: {
  client: Client
  runId: string
  item: RunnerItem | null
  onClose: () => void
  onSent: () => void
}) {
  const toast = useToast()
  const [message, setMessage] = useState('')
  const [aboutItem, setAboutItem] = useState(!!item)
  const send = useMutation({
    mutationFn: () =>
      unwrap(
        client.POST('/api/v1/runner/help', {
          body: {
            runId,
            itemId: aboutItem && item ? item.itemId : null,
            message: message.trim() || null,
          },
        }),
      ),
    onSuccess: () => {
      toast('A leader has been told')
      onSent()
      onClose()
    },
  })
  return (
    <Modal
      open
      variant="sheet"
      onClose={onClose}
      title="Ask a leader for help"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            size="lg"
            busy={send.isPending}
            onClick={() => send.mutate()}
          >
            Get help now
          </Button>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-soft">
        A leader sees this right away on the dashboard and their phone. You
        don’t have to say anything else, but it helps to know what’s wrong.
      </p>
      {item && (
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input
            type="checkbox"
            className="size-5"
            checked={aboutItem}
            onChange={(e) => setAboutItem(e.target.checked)}
          />
          <span>
            It’s about <strong>{item.title}</strong>
          </span>
        </label>
      )}
      <Textarea
        rows={3}
        maxLength={300}
        aria-label="What's going on (optional)"
        placeholder="What’s going on? (optional)"
        value={message}
        onChange={(e) => setMessage(e.target.value)}
      />
      {send.error && (
        <div className="text-sm text-bad">
          Not sent: {(send.error as Error).message}
        </div>
      )}
    </Modal>
  )
}
