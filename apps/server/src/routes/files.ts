import fs from 'node:fs'
import { FileMeta, IdParams } from '@runbook/contract'
import type { FastifyReply } from 'fastify'
import type { Api } from '../app.ts'
import type { FileDoc } from '../db.ts'
import { requireAdmin } from '../lib/auth.ts'
import { oid, type AppContext } from '../lib/context.ts'
import { badRequest, notFound } from '../lib/errors.ts'
import { absolutePath, storeFile } from '../lib/files.ts'
import * as map from '../lib/map.ts'
import { readMultipart } from '../lib/multipart.ts'

export function sendStoredFile(
  ctx: AppContext,
  reply: FastifyReply,
  f: FileDoc,
) {
  const disposition =
    f.mime.startsWith('image/') ||
    f.mime === 'application/pdf' ||
    f.mime.startsWith('video/')
      ? 'inline'
      : 'attachment'
  reply
    .header('content-type', f.mime)
    .header('content-length', f.size)
    .header('cache-control', 'private, max-age=3600')
    .header('x-content-type-options', 'nosniff')
    .header(
      'content-disposition',
      `${disposition}; filename="${encodeURIComponent(f.name)}"`,
    )
  return reply.send(fs.createReadStream(absolutePath(ctx, f)))
}

export function fileRoutes(app: Api, ctx: AppContext) {
  const admin = requireAdmin(ctx)
  const tags = ['files']

  app.post(
    '/files',
    {
      schema: {
        tags,
        summary:
          'Upload a training file (multipart field "file"). Images are re-encoded; PDFs and MP4 are accepted.',
        consumes: ['multipart/form-data'],
        response: { 200: FileMeta },
      },
      preHandler: admin,
    },
    async (req) => {
      const settings = await ctx.settings()
      const { file } = await readMultipart(req, settings.maxFileMb * 1_048_576)
      if (!file) throw badRequest('Attach a file')
      return map.file(
        await storeFile(ctx, file, 'training', settings.maxFileMb * 1_048_576),
      )
    },
  )

  app.get(
    '/files/:id',
    {
      schema: { tags, summary: 'Download a file (admin)', params: IdParams },
      preHandler: admin,
    },
    async (req, reply) => {
      const f = await ctx.c.files.findOne({
        _id: oid(req.params.id),
        campusId: ctx.campusId,
      })
      if (!f) throw notFound('File not found')
      return sendStoredFile(ctx, reply, f)
    },
  )
}
