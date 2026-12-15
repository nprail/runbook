import { useEffect, useRef, useState } from 'react'
import type { RealtimeEvent } from './types'
import { credentialHeaders, type RunnerCredential } from './client'

export type ConnectionState = 'connecting' | 'open' | 'offline'

/**
 * Subscribe to an SSE endpoint with fetch streaming, so role-link and device
 * credentials travel in headers (never in the URL). Reconnects with backoff and
 * calls onReconnect so callers refetch (spec 7.1).
 */
export function useEventStream(
  url: string | null,
  cred: RunnerCredential | null,
  onEvent: (e: RealtimeEvent) => void,
  onReconnect?: () => void,
): ConnectionState {
  const [state, setState] = useState<ConnectionState>('connecting')
  const handlers = useRef({ onEvent, onReconnect })
  handlers.current = { onEvent, onReconnect }
  const credKey = cred ? JSON.stringify(cred) : ''

  useEffect(() => {
    if (!url) return
    let stopped = false
    let controller: AbortController | null = null
    let attempt = 0
    let everOpened = false

    const connect = async () => {
      while (!stopped) {
        controller = new AbortController()
        try {
          const res = await fetch(url, {
            headers: {
              accept: 'text/event-stream',
              ...(cred ? credentialHeaders(cred) : {}),
            },
            credentials: 'same-origin',
            signal: controller.signal,
          })
          if (!res.ok || !res.body) throw new Error(`SSE ${res.status}`)
          setState('open')
          if (everOpened) handlers.current.onReconnect?.()
          everOpened = true
          attempt = 0
          const reader = res.body
            .pipeThrough(new TextDecoderStream())
            .getReader()
          let buf = ''
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            buf += value
            let idx
            while ((idx = buf.indexOf('\n\n')) >= 0) {
              const block = buf.slice(0, idx)
              buf = buf.slice(idx + 2)
              const data = block
                .split('\n')
                .filter((l) => l.startsWith('data:'))
                .map((l) => l.slice(5).trim())
                .join('\n')
              const isNamed = block
                .split('\n')
                .some((l) => l.startsWith('event:'))
              if (data && !isNamed) {
                try {
                  handlers.current.onEvent(JSON.parse(data) as RealtimeEvent)
                } catch {
                  /* ignore malformed */
                }
              }
            }
          }
          throw new Error('stream closed')
        } catch {
          if (stopped) return
          setState('offline')
          attempt++
          await new Promise((r) =>
            setTimeout(r, Math.min(15_000, 1000 * 2 ** Math.min(attempt, 4))),
          )
        }
      }
    }
    void connect()

    const onOnline = () => controller?.abort()
    window.addEventListener('online', onOnline)
    return () => {
      stopped = true
      controller?.abort()
      window.removeEventListener('online', onOnline)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, credKey])

  return state
}
