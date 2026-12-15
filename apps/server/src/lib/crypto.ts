import {
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto'
import { hash, verify } from '@node-rs/argon2'

export const sha256 = (s: string) =>
  createHash('sha256').update(s).digest('hex')

/** 256-bit device tokens (spec 10). */
export const newDeviceToken = () =>
  `rbd_${randomBytes(32).toString('base64url')}`
/** 128-bit+ role link slugs: 22 base64url chars = 132 bits. */
export const newSlug = () => randomBytes(17).toString('base64url').slice(0, 22)
export const newSessionToken = () => randomBytes(32).toString('base64url')
export const newCsrfToken = () => randomBytes(24).toString('base64url')

// Unambiguous alphabet for pairing codes (no 0/O/1/I/L).
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export function newPairingCode(): string {
  let s = ''
  for (let i = 0; i < 8; i++)
    s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  return s
}
export const normalizePairingCode = (code: string) =>
  code.toUpperCase().replace(/[^A-Z0-9]/g, '')

export const hashPassword = (pw: string) =>
  hash(pw, { algorithm: 2 /* Argon2id */ })
export const verifyPassword = (h: string, pw: string) =>
  verify(h, pw).catch(() => false)

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

export function newItemId(): string {
  return `i_${randomBytes(6).toString('base64url')}`
}
