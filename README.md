# Runbook

Open-source, self-hosted checklists for church media and production teams. Every volunteer role (ProPresenter, Sound, Camera 1, Stream…) gets a **Setup / Service / Shutdown** checklist that volunteers check off on a station iPad or their phone, with no login. Leaders build the checklists, watch progress live, and get problem reports with photos.

![Dashboard](docs/screenshots/01-dashboard.png)

| Station (iPad or any browser)               | Phone role page                                                   |
| ------------------------------------------- | ----------------------------------------------------------------- |
| ![Station](docs/screenshots/12-station.png) | <img src="docs/screenshots/10-phone.png" width="300" alt="Phone"> |

## Features

- **Roles and checklists**: drag-and-drop editor with drafts and versioned publishing, deadlines relative to the service start or end, required/optional items, tips, and paste-a-list import.
- **Services**: one-off services and weekly schedule rules; services auto-open, auto-close and can be reopened.
- **Live dashboard**: per-role progress, overdue items and roles that haven’t started, updated in real time (SSE), plus a recap of the last service.
- **Stations**: pair an iPad or browser with a one-time code; a station can hold several roles and remembers the last one used.
- **Role links**: a QR-printable link per role for phones, rotatable at any time.
- **Problem reports** with photos (resized, location data removed), acknowledged and resolved by leaders, and turned into tips.
- **One-off steps**: add extra steps to a single service (a baptism, a guest video) without changing the normal checklist.
- **Need help**: volunteers tap one button to call a leader, see who is on the way, and cancel when sorted.
- **Trends**: completion, Setup timing and the most-skipped steps across recent weeks.
- **Notifications**: web push to leaders' phones and computers for help requests, reports and roles falling behind. The server makes its own keys, so there is no third-party account (HTTPS required; on iPhone, add Runbook to the Home Screen first).
- **Light and dark themes**, chosen per device.
- **Training**: videos (YouTube/Vimeo embeds), files and Markdown guides attached to roles or individual items.
- **Admins, settings and export**: multiple admins with temporary passwords, church-wide settings, and JSON/CSV export of everything.

The full design is in [docs/spec.md](docs/spec.md). The native iPad app is planned separately; until then, any browser at `/station` works as a station.

## Run it with Docker

```bash
curl -O https://raw.githubusercontent.com/nprail/runbook/main/docker/compose.yml
docker compose up -d
```

Open http://localhost:3000 and finish the setup wizard (church name, time zone, first admin). Images are published to `ghcr.io/nprail/runbook` for `linux/amd64` and `linux/arm64` (`latest`, version tags such as `0.1.0`, and `sha-…`).

Environment variables (everything else is in Settings):

| Variable    | Default                             | Purpose                                               |
| ----------- | ----------------------------------- | ----------------------------------------------------- |
| `MONGO_URL` | `mongodb://127.0.0.1:27017/runbook` | MongoDB connection string                             |
| `DATA_DIR`  | `/data`                             | Uploaded files and generated secrets (mount a volume) |
| `PORT`      | `3000`                              | HTTP port                                             |
| `HOST`      | `0.0.0.0`                           | Bind address                                          |

Put it behind HTTPS (Caddy, Traefik, nginx) for anything beyond a local network, and set **Settings → Public address** to the URL people use so role links and QR codes are right.

### Admin CLI

```bash
docker compose exec runbook node cli reset-password you@example.org
```

```bash
docker compose exec runbook node cli seed-demo
```

`seed-demo` loads demo data into an empty install (sign in as `demo@example.org` / `runbook-demo`).

## Development

Requirements: Node.js 26 and npm 11. MongoDB is only needed for `npm run dev`; tests use an in-memory MongoDB.

```bash
npm install
```

```bash
docker run -d --name runbook-mongo -p 27017:27017 mongo:8
```

```bash
DATA_DIR=.data npm run dev
```

The API runs on http://localhost:3000 and the web app on http://localhost:5173 (proxying `/api`).

| Command                                   | What it does                                                                           |
| ----------------------------------------- | -------------------------------------------------------------------------------------- |
| `npm run lint` / `npm run typecheck`      | ESLint and TypeScript across the workspace                                             |
| `npm run format` / `npm run format:check` | Format with Prettier, or check formatting (CI runs the check)                          |
| `npm test`                                | Unit and API tests (Vitest; server tests use mongodb-memory-server)                    |
| `npm run build`                           | Builds the server bundle and the web app                                               |
| `npm run test:e2e`                        | Playwright tests against the built app; screenshots land in `apps/web/e2e/screenshots` |
| `npm run gen:api`                         | Regenerates `openapi.json` from the Zod schemas and the web client types               |

### Layout

- `packages/contract`: Zod schemas shared by server and web, time helpers, and the generated `openapi.json`
- `apps/server`: Fastify 5 + MongoDB API, scheduler, SSE, file storage and CLI
- `apps/web`: React 19 + Vite + Tailwind admin, station and phone UI
- `docker/`: Dockerfile and Compose file
- `docs/`: spec and mockups

The API is described by OpenAPI at `/api/v1/openapi.json`.

## License

[MIT](LICENSE)
