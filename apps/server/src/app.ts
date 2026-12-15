import fs from 'node:fs'
import path from 'node:path'
import cookie from '@fastify/cookie'
import helmet from '@fastify/helmet'
import multipart from '@fastify/multipart'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import swagger from '@fastify/swagger'
import Fastify, {
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyServerOptions,
  type RawReplyDefaultExpression,
  type RawRequestDefaultExpression,
  type RawServerDefault,
} from 'fastify'
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod'
import { VERSION } from './config.ts'
import type { AppContext } from './lib/context.ts'
import { sha256 } from './lib/crypto.ts'
import { HttpError } from './lib/errors.ts'
import { authRoutes } from './routes/auth.ts'
import { dashboardRoutes } from './routes/dashboard.ts'
import { deviceRoutes } from './routes/devices.ts'
import { exportRoutes } from './routes/export.ts'
import { fileRoutes } from './routes/files.ts'
import { helpRoutes } from './routes/help.ts'
import { pushRoutes } from './routes/push.ts'
import { reportRoutes } from './routes/reports.ts'
import { roleRoutes } from './routes/roles.ts'
import { runnerRoutes } from './routes/runner.ts'
import { serviceRoutes } from './routes/services.ts'
import { settingsRoutes } from './routes/settings.ts'
import { systemRoutes } from './routes/system.ts'
import { tipRoutes } from './routes/tips.ts'
import { trainingRoutes } from './routes/training.ts'
import { userRoutes } from './routes/users.ts'

export type Api = FastifyInstance<
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  FastifyBaseLogger,
  ZodTypeProvider
>

export interface BuildOptions {
  ctx: AppContext
  cookieSecret: string
  logger?: FastifyServerOptions['logger'] | boolean
  webDir?: string | null
  trustProxy?: boolean
}

/** Role link slugs and tokens must never reach the logs (spec 5.1, 10). */
export function redactUrl(url: string): string {
  return url
    .replace(/\/r\/[A-Za-z0-9_-]+/g, '/r/[redacted]')
    .replace(/([?&](?:token|slug|link)=)[^&]+/g, '$1[redacted]')
}

export async function buildApp(opts: BuildOptions): Promise<Api> {
  const { ctx } = opts
  const logger =
    opts.logger === false
      ? false
      : {
          level: process.env.LOG_LEVEL ?? 'info',
          redact: {
            paths: [
              'req.headers.authorization',
              'req.headers.cookie',
              'req.headers["x-role-link"]',
              'req.headers["x-csrf-token"]',
              'res.headers["set-cookie"]',
            ],
            censor: '[redacted]',
          },
          serializers: {
            req(req: { method: string; url: string; ip?: string }) {
              return { method: req.method, url: redactUrl(req.url), ip: req.ip }
            },
          },
          ...(typeof opts.logger === 'object' ? opts.logger : {}),
        }

  const app = Fastify({
    logger,
    trustProxy: opts.trustProxy ?? true,
    bodyLimit: 2 * 1024 * 1024,
  }).withTypeProvider<ZodTypeProvider>()

  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)

  app.setErrorHandler((err, req, reply) => {
    if (hasZodFastifySchemaValidationErrors(err)) {
      const first = err.validation[0]
      const where = first?.instancePath
        ? `${first.instancePath.replace(/^\//, '').replace(/\//g, '.')}: `
        : ''
      return reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: `${where}${first?.message ?? 'Invalid request'}`,
      })
    }
    if (isResponseSerializationError(err)) {
      req.log.error({ err, cause: err.cause }, 'response serialization failed')
      return reply.code(500).send({
        statusCode: 500,
        error: 'Internal Server Error',
        message: 'Response did not match schema',
      })
    }
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({
        statusCode: err.statusCode,
        error: err.code,
        message: err.message,
      })
    }
    const e = err as { statusCode?: number; message?: string; code?: string }
    const status =
      e.statusCode && e.statusCode >= 400 && e.statusCode < 600
        ? e.statusCode
        : 500
    if (status >= 500) req.log.error({ err }, 'request failed')
    return reply.code(status).send({
      statusCode: status,
      error: status >= 500 ? 'Internal Server Error' : (e.code ?? 'Error'),
      message: status >= 500 ? 'Something went wrong' : (e.message ?? 'Error'),
    })
  })

  await app.register(cookie, { secret: opts.cookieSecret })
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: [
          "'self'",
          'data:',
          'blob:',
          'https://i.ytimg.com',
          'https://i.vimeocdn.com',
        ],
        mediaSrc: ["'self'", 'blob:', 'https:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        frameSrc: [
          "'self'",
          'blob:',
          'https://www.youtube-nocookie.com',
          'https://www.youtube.com',
          'https://player.vimeo.com',
        ],
        workerSrc: ["'self'"],
        manifestSrc: ["'self'"],
        // LAN installs over plain HTTP are supported, so never force an upgrade.
        upgradeInsecureRequests: null,
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: false,
  })
  await app.register(rateLimit, {
    global: true,
    max: 600,
    timeWindow: '1 minute',
    keyGenerator(req) {
      const link = req.headers['x-role-link']
      if (typeof link === 'string' && link) return `link:${sha256(link)}`
      const authz = req.headers.authorization
      if (authz?.startsWith('Bearer ')) return `dev:${sha256(authz)}`
      return `ip:${req.ip}`
    },
  })
  await app.register(multipart, {
    limits: { files: 1, fileSize: 500 * 1024 * 1024 },
  })

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Runbook API',
        version: VERSION,
        description:
          'Self-hosted role checklists for church media teams. Service times are floating local strings (YYYY-MM-DDTHH:mm).',
        license: { name: 'MIT' },
      },
      servers: [{ url: '/' }],
      components: {
        securitySchemes: {
          session: { type: 'apiKey', in: 'cookie', name: 'rb_session' },
          csrf: { type: 'apiKey', in: 'header', name: 'x-csrf-token' },
          device: { type: 'http', scheme: 'bearer' },
          roleLink: { type: 'apiKey', in: 'header', name: 'x-role-link' },
        },
      },
    },
    transform: jsonSchemaTransform,
  })

  await app.register(
    async (api) => {
      const a = api.withTypeProvider<ZodTypeProvider>() as unknown as Api
      systemRoutes(a, ctx)
      authRoutes(a, ctx)
      userRoutes(a, ctx)
      settingsRoutes(a, ctx)
      roleRoutes(a, ctx)
      serviceRoutes(a, ctx)
      dashboardRoutes(a, ctx)
      reportRoutes(a, ctx)
      helpRoutes(a, ctx)
      pushRoutes(a, ctx)
      tipRoutes(a, ctx)
      trainingRoutes(a, ctx)
      fileRoutes(a, ctx)
      deviceRoutes(a, ctx)
      runnerRoutes(a, ctx)
      exportRoutes(a, ctx)
    },
    { prefix: '/api/v1' },
  )

  app.get('/healthz', { schema: { hide: true } }, async () => {
    await ctx.database.db.command({ ping: 1 })
    return { ok: true, version: VERSION }
  })

  const webDir = opts.webDir
  if (webDir && fs.existsSync(path.join(webDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: webDir,
      wildcard: false,
      setHeaders(reply, filePath) {
        if (filePath.includes(`${path.sep}assets${path.sep}`))
          reply.header('cache-control', 'public, max-age=31536000, immutable')
        else reply.header('cache-control', 'no-cache')
      },
    })
    app.setNotFoundHandler((req, reply) => {
      if (
        req.method === 'GET' &&
        !req.url.startsWith('/api/') &&
        req.headers.accept?.includes('text/html')
      ) {
        return reply.header('cache-control', 'no-cache').sendFile('index.html')
      }
      return reply
        .code(404)
        .send({ statusCode: 404, error: 'Not Found', message: 'Not found' })
    })
  }

  return app as unknown as Api
}
