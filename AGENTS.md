# AGENTS.md

Guidance for AI coding agents (and humans) working in this repository.

## Rules

- **No AI co-author tags in commits or pull requests.** Do not add `Co-Authored-By:` trailers for an AI assistant (Claude, Copilot, ChatGPT or any other), "Generated with …" footers, or similar AI attribution lines to commit messages, PR titles or PR descriptions.
- Never commit secrets, `.env` files, `DATA_DIR` contents or `apps/web/e2e/.seed.json`.
- Keep `docs/spec.md` the source of truth for behavior; update it when behavior changes.

## Project

npm workspaces (Node.js 26, npm 11, TypeScript 6). Use npm, not pnpm or yarn; `package-lock.json` is the lockfile.

- `packages/contract`: Zod schemas, shared types and wall-clock time helpers. Both apps import TypeScript source directly (imports use `.ts` extensions).
- `apps/server`: Fastify 5 + MongoDB. Routes in `src/routes`, shared logic in `src/lib`. Bundled with esbuild into `dist/index.js` and `dist/cli.js`.
- `apps/web`: React 19, Vite, Tailwind 4, TanStack Router (code-based, `src/router.tsx`) and Query, openapi-fetch.

## Conventions

- API contract flow: edit Zod schemas in `packages/contract/src/index.ts` → use them in Fastify route schemas → run `npm run gen:api` to regenerate `packages/contract/openapi.json` and `apps/web/src/api/schema.d.ts`. Commit both; CI fails if they are stale.
- Service times are floating local strings (`YYYY-MM-DDTHH:mm`) in the campus time zone. The server computes `nowLocal` and minutes-until values; clients never do time-zone math.
- Admin requests use a cookie session plus an `x-csrf-token` header on mutations. Runner requests use a station bearer token, an `x-role-link` header, or an admin session (preview). Never put credentials in URLs.
- Formatting is Prettier (`.prettierrc.json`: no semicolons, single quotes, trailing commas everywhere, parentheses around arrow parameters). Run `npm run format` before committing; CI runs `npm run format:check`. Generated files are listed in `.prettierignore`.
- UI copy is plain and volunteer-friendly; keep touch targets at least 44 px.

## Checks before committing

```bash
npm run lint && npm run format:check && npm run typecheck && npm test && npm run build && npm run test:e2e
```
