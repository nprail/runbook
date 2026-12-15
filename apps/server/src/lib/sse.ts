import type { FastifyReply, FastifyRequest } from 'fastify';
import type { RealtimeEvent } from '@runbook/contract';
import type { AppContext } from './context.ts';

/**
 * Server-sent events over the in-process bus. Behind a reverse proxy, response
 * buffering must be off for these routes (X-Accel-Buffering hints nginx).
 */
export function openSse(req: FastifyRequest, reply: FastifyReply, ctx: AppContext, accept: (e: RealtimeEvent) => boolean) {
  reply.hijack();
  const raw = reply.raw;
  raw.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  raw.write('retry: 3000\n\nevent: ready\ndata: {}\n\n');
  const unsubscribe = ctx.bus.subscribe((e) => {
    if (accept(e)) raw.write(`data: ${JSON.stringify(e)}\n\n`);
  });
  const ping = setInterval(() => raw.write(': ping\n\n'), 25_000);
  const close = () => {
    clearInterval(ping);
    unsubscribe();
  };
  req.raw.on('close', close);
  raw.on('error', close);
}
