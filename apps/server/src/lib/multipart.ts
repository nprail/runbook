import type { FastifyRequest } from 'fastify'
import { badRequest } from './errors.ts'
import type { IncomingFile } from './files.ts'

/** Read a multipart body: text fields plus at most one file, capped at maxBytes. */
export async function readMultipart(
  req: FastifyRequest,
  maxBytes: number,
): Promise<{ fields: Record<string, string>; file: IncomingFile | null }> {
  if (!req.isMultipart()) throw badRequest('Expected multipart/form-data')
  const fields: Record<string, string> = {}
  let file: IncomingFile | null = null
  for await (const part of req.parts({
    limits: { fileSize: maxBytes + 1, fields: 20, fieldSize: 100_000 },
  })) {
    if (part.type === 'file') {
      const buffer = await part.toBuffer()
      if (part.file.truncated || buffer.length > maxBytes) {
        throw Object.assign(
          new Error(
            `File is larger than ${Math.round(maxBytes / 1_048_576)} MB`,
          ),
          { statusCode: 413 },
        )
      }
      if (buffer.length)
        file = { filename: part.filename, mimetype: part.mimetype, buffer }
    } else {
      fields[part.fieldname] = String(part.value ?? '')
    }
  }
  return { fields, file }
}
