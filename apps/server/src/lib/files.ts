import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import type { FileDoc } from '../db.ts'
import type { AppContext } from './context.ts'
import { HttpError } from './errors.ts'

export interface IncomingFile {
  filename: string
  mimetype: string
  buffer: Buffer
}

const IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'image/gif',
  'image/avif',
])

function sniff(buf: Buffer): 'pdf' | 'mp4' | null {
  if (buf.subarray(0, 4).toString('latin1') === '%PDF') return 'pdf'
  if (buf.subarray(4, 8).toString('latin1') === 'ftyp') return 'mp4'
  return null
}

/** Re-encode an image: auto-orient, cap size, strip EXIF/GPS (spec 10). */
export async function reencodeImage(buf: Buffer): Promise<Buffer> {
  try {
    return await sharp(buf, { failOn: 'error' })
      .rotate()
      .resize({
        width: 2000,
        height: 2000,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer()
  } catch {
    throw new HttpError(415, 'That image could not be read')
  }
}

export async function storeFile(
  ctx: AppContext,
  input: IncomingFile,
  kind: 'photo' | 'training',
  maxBytes: number,
): Promise<FileDoc> {
  if (input.buffer.length > maxBytes)
    throw new HttpError(
      413,
      `File is larger than ${Math.round(maxBytes / 1_048_576)} MB`,
    )
  let data: Buffer
  let mime: string
  let name = path
    .basename(input.filename || 'upload')
    .replace(/[^\w.\- ()]/g, '_')
    .slice(0, 120)
  if (IMAGE_MIMES.has(input.mimetype) || kind === 'photo') {
    data = await reencodeImage(input.buffer)
    mime = 'image/jpeg'
    name = name.replace(/\.[^.]+$/, '') + '.jpg'
  } else {
    const kindOf = sniff(input.buffer)
    if (kindOf === 'pdf') mime = 'application/pdf'
    else if (kindOf === 'mp4') mime = 'video/mp4'
    else
      throw new HttpError(
        415,
        'Only images, PDFs and MP4 videos can be uploaded',
      )
    data = input.buffer
  }
  const rel = path.join(
    'uploads',
    `${randomUUID()}${mime === 'image/jpeg' ? '.jpg' : mime === 'application/pdf' ? '.pdf' : '.mp4'}`,
  )
  const abs = path.join(ctx.dataDir, rel)
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await fs.writeFile(abs, data, { mode: 0o640 })
  const doc: FileDoc = ctx.base({
    name,
    mime,
    size: data.length,
    kind,
    path: rel,
    roleScope: null,
  })
  await ctx.c.files.insertOne(doc)
  return doc
}

export function absolutePath(ctx: AppContext, f: FileDoc): string {
  const abs = path.resolve(ctx.dataDir, f.path)
  if (!abs.startsWith(path.resolve(ctx.dataDir) + path.sep))
    throw new HttpError(404, 'Not found')
  return abs
}
