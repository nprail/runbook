import createClient, { type Middleware } from 'openapi-fetch'
import type { paths } from './schema'

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

let csrfToken: string | null = null
export const setCsrfToken = (t: string | null) => {
  csrfToken = t
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** Admin client: cookie session plus a CSRF header on mutations. */
export const api = createClient<paths>({
  baseUrl: '',
  credentials: 'same-origin',
})
api.use({
  onRequest({ request }) {
    if (csrfToken && MUTATING.has(request.method))
      request.headers.set('x-csrf-token', csrfToken)
    return request
  },
} satisfies Middleware)

export type RunnerCredential =
  | { kind: 'link'; slug: string }
  | { kind: 'device'; token: string }
  | { kind: 'admin' }

export function credentialHeaders(
  cred: RunnerCredential,
): Record<string, string> {
  if (cred.kind === 'link') return { 'x-role-link': cred.slug }
  if (cred.kind === 'device') return { authorization: `Bearer ${cred.token}` }
  return csrfToken ? { 'x-csrf-token': csrfToken } : {}
}

/** Runner client for a role link, a paired station, or an admin preview. */
export function runnerClient(cred: RunnerCredential) {
  const c = createClient<paths>({ baseUrl: '', credentials: 'same-origin' })
  c.use({
    onRequest({ request }) {
      for (const [k, v] of Object.entries(credentialHeaders(cred))) {
        if (k === 'x-csrf-token' && !MUTATING.has(request.method)) continue
        request.headers.set(k, v)
      }
      return request
    },
  } satisfies Middleware)
  return c
}

/** Unwrap an openapi-fetch result, throwing ApiError with the server's message. */
export async function unwrap<T>(
  p: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await p
  if (error !== undefined || !response.ok) {
    const msg =
      (error as { message?: string } | undefined)?.message ??
      response.statusText ??
      'Request failed'
    throw new ApiError(response.status, msg)
  }
  return data as T
}

/** Plain fetch for multipart uploads and file downloads. */
export async function rawFetch(
  url: string,
  init: RequestInit & { cred?: RunnerCredential } = {},
): Promise<Response> {
  const headers = new Headers(init.headers)
  if (init.cred)
    for (const [k, v] of Object.entries(credentialHeaders(init.cred)))
      headers.set(k, v)
  else if (csrfToken && init.method && MUTATING.has(init.method))
    headers.set('x-csrf-token', csrfToken)
  const res = await fetch(url, { ...init, headers, credentials: 'same-origin' })
  if (!res.ok) {
    let message = res.statusText
    try {
      message = (await res.json()).message ?? message
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, message)
  }
  return res
}
