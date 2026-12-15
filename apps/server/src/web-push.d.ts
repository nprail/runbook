/** Types for the parts of web-push 4 (ESM, untyped) that Runbook uses. */
declare module 'web-push' {
  export interface PushSubscription {
    endpoint: string
    keys: { p256dh: string; auth: string }
  }
  export interface SendOptions {
    vapidDetails: { subject: string; publicKey: string; privateKey: string }
    TTL?: number
    urgency?: 'very-low' | 'low' | 'normal' | 'high'
    topic?: string
    timeout?: number
  }
  export interface SendResult {
    statusCode: number
    body: string
    headers: Record<string, string>
  }
  export class WebPushError extends Error {
    statusCode: number
    body: string
  }
  export function generateVAPIDKeys(): { publicKey: string; privateKey: string }
  export function sendNotification(
    subscription: PushSubscription,
    payload: string,
    options: SendOptions,
  ): Promise<SendResult>
}
