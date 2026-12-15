/**
 * Emit the OpenAPI document from the Zod contract (spec 5). The iPad client and the
 * web client's types are generated from this file, so it is committed and checked
 * by a snapshot test.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ObjectId } from 'mongodb';
import { buildApp } from '../src/app.ts';
import type { Database } from '../src/db.ts';
import { AppContext } from '../src/lib/context.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../../../packages/contract/openapi.json');

const ctx = new AppContext({ c: {} } as unknown as Database, new ObjectId(), '/tmp');
const app = await buildApp({ ctx, cookieSecret: 'x'.repeat(32), logger: false });
await app.ready();
await fs.writeFile(out, JSON.stringify(app.swagger(), null, 2) + '\n');
await app.close();
console.log(`wrote ${path.relative(process.cwd(), out)}`);
