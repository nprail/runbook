# Runbook: Technical Spec

Working name: **Runbook**. Open source (MIT), self-hosted. Status: draft v0.4 (floating service times).

---

## 1. Goals and non-goals

**Goals**

- Give every volunteer role a Setup / Service / Shutdown checklist, usable with no login on a station iPad or a phone.
- Give leaders a live dashboard of progress, plus a way to collect and fix problems volunteers hit.
- Attach training (video, guide, link) next to each checklist.
- Be easy to self-host: one `docker compose up`, with configuration done in the web UI.

**Non-goals (v1)**

- Scheduling or service planning (stays in Planning Center).
- AI "talk-it-out" capture, Notion/Docs import (v2).
- Multi-tenant SaaS, billing.
- Horizontal scaling: v1 runs as a single server instance (see 5.1).
- Per-volunteer attribution (kiosks and role links are role-scoped, no identity).
- Third-party notification services. Web push uses the server's own VAPID keys (see 4.6); there is no account with any push provider.
- Email sending (no SMTP; password reset is a CLI command).
- Offline support. The iPad app and role pages are online-only and show a clear connection banner (v2 candidate).

## 2. Users and access

| Actor                  | How they get in                                                 | Can do                                                                                                                                                                             |
| ---------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Admin / leader**     | Email + password (optional OIDC later), cookie session          | Everything: build roles, templates, services, training, review dashboard, triage reports, manage kiosks, links and other admins. All admins are equal (no permission levels in v1) |
| **Kiosk (iPad)**       | Paired device token, scoped to a **station**: one or more roles | Switch between the station's roles, open a role's active checklist, check items, report an issue, view training                                                                    |
| **Volunteer on phone** | Role link or QR (long random slug, revocable)                   | Same as kiosk, for the one role the link belongs to                                                                                                                                |

No volunteer accounts. Anyone with a role link can act on that role, so links are revocable and rotatable.

## 3. Core concepts

- **Campus**: a location. Single campus in v1 UI, but every record carries `campusId` so multi-campus is not a migration later.
- **Role**: e.g. ProPresenter, Sound, Camera 1, Stream. Owns a checklist template.
- **Checklist template**: ordered items grouped into phases `setup | service | shutdown`, with versioning. Each item has a stable `itemId` that never changes across versions, so history and reviews line up week to week.
- **Service**: a dated event (Sunday 9:00 service, Wednesday meeting). Created manually or from a recurring schedule. Its times are **floating local times**: stored as zone-agnostic strings like `2026-12-14T09:00`, never as UTC instants (see 6.1).
- **Station**: what a paired iPad is assigned to: one or more roles. Single-role stations open straight to the checklist; multi-role stations show a role switcher and remember the last role used on that device.
- **Run**: one role's execution of its checklist for one service. Created for all active roles when the service is created, and lazily when a role is added or first opened later.
- **Report**: a volunteer-flagged problem on a template item during a run. Leader triages it; a resolved report can be saved as a **Tip** that shows beside that item from then on. Tips belong to the role and `itemId`, not to a template version, so they survive republishing.
- **Training**: items attached to a role or a checklist item (video URL, uploaded file, markdown guide).

**Naming:** **Attention** (what needs a leader now), **Tip** (a saved fix shown beside an item), **Recap** (review of the previous service). "Report", "Role", "Checklist" and the Setup/Service/Shutdown phases stay generic.

## 4. v1 features

### 4.1 Checklists and kiosk

- Phase tabs or sections (Setup, Service, Shutdown) with big tap targets.
- Check, uncheck, and optional per-item note. Items can be marked `required`.
- Optional **deadline** per item: minutes before or after an anchor. The anchor is the service start for Setup and Service items and the service end for Shutdown items. If a service has no end time, end = start + the default service length (a setting, default 75 min). Deadlines are computed on the local wall clock (see 6.1). Overdue required items feed the dashboard.
- Per-run progress ring and "phase complete" state.
- Item detail sheet: description, saved Tips, linked training, **Report** button.
- Multi-role stations: role switcher in the header; the last role used is remembered on the device.
- Idle reset: kiosk returns to the role home after N minutes.
- Services auto-rollover: kiosk shows the next/current service's run automatically.
- **One-off steps:** an admin can add extra steps to one service for one role (a baptism, a guest video) without touching the role's template. They have the same fields as template items, get stable ids prefixed `x`, sort after the template's items in each phase, count toward progress, show a "This service only" tag, and cannot be changed once the service is closed.
- **Need help:** a button on every checklist (and "Ask for help" on an item) lets a volunteer ask a leader to come, with an optional step and message. A run has at most one active request; asking again updates it. The volunteer sees "A leader has been told" and then "<name> is on the way" once a leader acknowledges, and can cancel ("I'm OK now").
- **Appearance:** each device chooses Match device, Light or Dark (stored locally, default Match device). The choice is applied before the first paint.

### 4.2 Dashboard (web)

- Grid of roles with phase, % complete, last activity, status (`not started | in progress | done | attention`). Percent complete = checked items divided by all items in the run (required and optional, all phases).
- **Attention** panel: help requests first (with "I'm on my way" and "Mark handled"), then open reports, required items unchecked past their deadline, and roles with no activity by their first Setup deadline (or, with none set, by 30 min before start; configurable).
- **Recap** (previous service): per-role completion, items most often skipped, time to complete each phase, reports raised.
- Live updates over SSE.
- **Trends** page: the last 4–26 weeks of closed services, with completion per service and per role, when the last role finished Setup relative to start, report and help-request counts, and the steps most often left unchecked ("skipped X of Y").

### 4.3 Reports and tips

- Volunteer taps Report on an item, adds text and/or a photo (photo capture from the iPad camera or phone is in v1).
- Leader inbox with status `open | acknowledged | resolved`.
- Resolve with an optional "save as Tip" that attaches to the role's item (by `itemId`).

### 4.4 Training tab

- Per-role and per-item training: video link (YouTube/Vimeo/direct), uploaded file, or markdown guide.
- Shown in a Training tab on the role page and inline on the item detail.

### 4.5 Admin

- Role and template editor (drag to reorder, bulk paste from text), publish new template version.
- Service scheduler (recurring rules plus one-offs).
- Kiosk management: create pairing code, name the station, assign one or more roles, revoke.
- **Users:** list, add, disable and delete admins. An admin sets a temporary password; the new admin must change it at first login. The last active admin cannot be disabled or deleted, and nobody can delete themselves.
- Role links and QR codes: generate, print, rotate.
- **Settings page** for everything that can reasonably live in the UI: church name, timezone, public URL, service window defaults, kiosk idle timeout, deadline thresholds, session length, upload limits, branding. See 9.
- Reopen a closed service or run (see 8).
- Data export (JSON and CSV) at any time.

### 4.6 Notifications (web push)

- Each admin turns notifications on per device in Settings and picks what to hear about: help requests, new reports, and roles that are behind or haven't started (sent once per role per service, using the Attention rules).
- Standard Web Push (RFC 8030/8291/8292). The server generates its VAPID key pair on first use and stores it in `/data/vapid.json`; no external account is needed. Delivery passes through the browser vendor's push relay, which only sees encrypted payloads.
- Requires HTTPS (or localhost). On iPhone and iPad the web app must be added to the Home Screen first; Settings explains this. Subscriptions the browser reports as gone (404/410) are deleted.

## 5. Architecture

```
runbook/                    npm workspaces monorepo, TypeScript
├─ packages/
│  ├─ contract/             Zod schemas, shared types, OpenAPI generation
│  └─ config/               tsconfig, eslint
├─ apps/
│  ├─ server/               Fastify + MongoDB
│  ├─ web/                  React + Vite + Tailwind
│  └─ ios/                  Native iPad app (SwiftUI)
└─ docker/                  Dockerfile, compose.yml
```

**TypeScript note:** everything is TypeScript except the native iPad app, which is Swift. The contract package defines Zod schemas, the server emits an OpenAPI document from them, and the iOS client is generated from that document (swift-openapi-generator), so the API stays single-sourced.

### 5.1 Server

- Node 26 (current), Fastify (latest major), `fastify-type-provider-zod`, `@fastify/swagger`, `@fastify/cookie`, `@fastify/rate-limit`, `@fastify/multipart`, `@fastify/helmet`, `@fastify/static`. All dependencies pinned to the latest stable releases at project start, updated with Renovate.
- MongoDB via the official driver (typed collections, Zod-validated at the edge). Mongoose not needed.
- Realtime: SSE for dashboard and kiosk updates, using an in-process event bus. **v1 is single-instance by design** (one `runbook` container); running several instances would drop events. Scaling out is a v2 item (Mongo change streams on a replica set). Behind a reverse proxy, response buffering must be off for `/events` routes (Caddy and Cloudflare Tunnel are fine by default).
- Clients refetch on reconnect.
- Files: stored on local disk under `/data/uploads` (report photos, training files). No S3. Images are resized and re-encoded on upload (sharp) and served through authenticated or slug-scoped routes.
- Jobs: lightweight in-process scheduler (service creation, auto-close, expired pairing codes). Recurring rules are plain local patterns (weekday plus `HH:mm`) expanded into floating local strings, so "9:00 AM" is always 9:00 AM and daylight saving never moves a service.
- Logging via pino with redaction: slugs in `/r/:slug` paths, device tokens and cookies are never logged. Health at `/healthz`.

### 5.2 Web app

- React (latest), Vite, Tailwind (latest), TanStack Router and Query, React Hook Form with Zod resolvers, dnd-kit for ordering.
- Two surfaces in one bundle: `/admin/*` (leaders) and `/r/:slug` (public role page for phones, mobile-first, installable PWA).
- Generated API client from the OpenAPI document.

### 5.3 iPad app

- SwiftUI, latest iPadOS as the deployment target, landscape and portrait, Guided Access friendly (single-app kiosk). Decision: native Swift, not Capacitor.
- Station support: a role switcher for multi-role stations; the last role is stored on the device (and mirrored to `devices.lastRoleId`).
- Online-only: no local database or outbox. Shows last loaded state with a connection banner and disables writes while offline; retries automatically.
- First launch: enter the server URL (or scan its QR), validated against `/api/v1/server-info` (name, version, API compatibility). Then the pairing screen: enter the 8-char code from admin. Receives a device token stored in Keychain.
- Networking: public hosts must be HTTPS. `NSAllowsLocalNetworking` is enabled so a LAN server (`http://192.168.x.x`, `*.local`) works for homelab installs; other cleartext hosts stay blocked by App Transport Security.
- App Review: the generic app needs a public demo server and a review login; plan this before submission.
- Camera capture for report photos. Refreshes on foreground; push (APNs) is v2.

## 6. Data model (MongoDB)

All documents: `_id: ObjectId`, `campusId`, `createdAt`, `updatedAt`.

```ts
// roles
{ name, slug, color, icon, order, archived, activeTemplateVersion }

// checklistTemplates  (one doc per role+version)
{ roleId, version, publishedAt|null,
  items: [{ itemId, phase: 'setup'|'service'|'shutdown', order, title,
            details?, required, dueOffsetMin?, trainingIds: [] }] }
// itemId is stable across versions; a published version is immutable, drafts have publishedAt: null

// tips  (independent of template versions)
{ roleId, itemId, text, sourceReportId?, createdAt, archived }

// services
{ name, startLocal: 'YYYY-MM-DDTHH:mm', endLocal?: 'YYYY-MM-DDTHH:mm', scheduleRuleId?, status: 'upcoming'|'live'|'closed', reopenUntil? /* UTC instant */,
  extraSteps?: [{ ...templateItem, roleId }] }   // one-off steps (4.1)

// runs  (role x service)
{ serviceId, roleId, templateVersion,
  items: { [itemId]: { done, doneAt?, note?, updatedAt, deviceId? } },
  phaseStatus: { setup, service, shutdown },
  firstActivityAt?, lastActivityAt?, completedAt?, reopenedAt?, reopenedBy? }

// helpRequests
{ serviceId, runId, roleId, itemId|null, message|null, status: 'open'|'acknowledged'|'resolved', acknowledgedAt?, acknowledgedBy?: { id, name }, resolvedAt?, resolvedBy?: 'volunteer'|'admin', source }

// pushSubscriptions  (endpoint unique)
{ userId, endpoint, keys: { p256dh, auth }, prefs: { help, report, behind }, label, lastSuccessAt?, failures }
// pushLog { _id: 'serviceId:kind:roleId', at }   // dedupes "behind" notices; TTL 7 days

// reports
{ serviceId, runId, roleId, itemId, text?, photoFileIds: [], status, resolvedAt?, resolution?, tipId? }

// training
{ roleId?, itemId?, type: 'video'|'file'|'markdown', title, url?, fileId?, body? }

// devices
{ name, roleIds: [], lastRoleId?, tokenHash, pairedAt, lastSeenAt, revokedAt? }   // a device is a station
{ pairingCodeHash, roleIds: [], name?, expiresAt }   // pairing codes, TTL index

// roleLinks
{ roleId, slug, createdAt, revokedAt?, uploadBytesUsed }   // slug stored as-is so admins can show, copy and print it; unique index

// scheduleRules { name, weekday, startTime: 'HH:mm', durationMin?, daysAhead }
// settings (single doc per campus; includes the IANA timezone; see 9), users { email, passwordHash, mustChangePassword, disabledAt? }, sessions, files, auditLog
```

**Indexes:** `runs {serviceId, roleId}` unique; `reports {status, createdAt}`; `devices {tokenHash}` unique; `roleLinks {slug}` unique; `tips {roleId, itemId}`; TTL on pairing codes and expired sessions; `services {campusId, startLocal}` (local strings sort correctly as text).

### 6.1 Time handling

- **Floating times:** `startLocal`, `endLocal` and recurring `startTime` are zone-agnostic strings (`YYYY-MM-DDTHH:mm`, no offset, no `Z`). They mean "9:00 on that day wherever the church is". They are never converted to UTC for storage, API payloads or exports.
- **The campus timezone is used for one thing:** converting the real current instant into the campus's local wall time (`nowLocal`) to compare against those strings. It lives in Settings (IANA name, per campus). Changing it never alters stored services.
- **Instants stay instants:** event timestamps such as `createdAt`, `updatedAt`, `doneAt`, `lastActivityAt`, `reopenUntil` and audit entries are real UTC instants. Showing one next to a service time converts it to campus local time first.
- **Deadlines and windows are wall-clock arithmetic:** `start + dueOffsetMin`, the runner window, auto-close and "starts in 38 min" are computed on local strings (add or subtract minutes on the local date-time). On the one night a year when clocks change, a service that spans the change is off by an hour; that is accepted.
- **Clients never do timezone math:** the server returns `nowLocal` (and minutes-until values) with runner and dashboard responses. The web app and iPad app only format and count down from that, so a kiosk with a wrong device timezone still shows the right schedule.
- **Ambiguous or missing local times** (the nonexistent 2:30 AM in spring, the repeated hour in fall) are allowed as stored; they only matter to the comparison above.

## 7. API (Fastify, `/api/v1`)

**Auth and devices**

- `POST /auth/login`, `POST /auth/logout`, `GET /me`
- `GET /server-info` (public: name, version, API compat), `POST /devices/pairing-codes` (admin, body: `roleIds`, optional name), `POST /devices/pair` (public, code → device token)
- `GET/PATCH/DELETE /devices` (PATCH edits name and roles), `POST /devices/:id/revoke`
- `GET/POST/PATCH/DELETE /users`, `POST /me/password`
- `POST /role-links`, `DELETE /role-links/:id`

**Admin**

- `GET/POST/PATCH/DELETE /roles`
- `GET/PUT /roles/:id/template` (`POST .../publish`)
- `GET/POST/PATCH /services`, `POST /services/:id/close`, `PUT /services/:id/steps` (one-off steps)
- `GET /dashboard/live`, `GET /dashboard/review?serviceId=`, `GET /dashboard/trends?weeks=`
- `GET /help`, `POST /help/:id/acknowledge`, `POST /help/:id/resolve`
- `GET /push/config`, `POST /push/subscriptions` (save, upsert by endpoint), `POST /push/subscriptions/lookup`, `POST /push/subscriptions/remove`, `POST /push/test`
- `GET/PATCH /reports`, `POST /reports/:id/resolve` (optional `saveAsTip`)
- `GET/POST/PATCH/DELETE /tips`
- `GET/POST/PATCH/DELETE /training`, `POST /files`
- `GET/PATCH /settings`
- `POST /services/:id/reopen`, `POST /runs/:id/reopen`
- `GET /export` (JSON/CSV)

**Runner (device token scoped to its roles, or a role link scoped to one role; the run's `roleId` must be allowed by the credential)**

- `GET /runner/stations/me` → the station's roles and last role (device tokens; a role link returns its single role)
- `GET /runner/current?roleId=` → current/next service run plus template, tips and training, and `nowLocal`
- `PUT /runner/runs/:runId/items/:itemId` → `{ done, note? }` (the server sets the timestamp)
- `POST /runner/reports` (multipart, photo)
- `POST /runner/help` (`{ runId, itemId?, message? }`), `POST /runner/help/:id/cancel`
- `GET /runner/events` (SSE)

### 7.1 Concurrency and realtime

- Item updates are idempotent `PUT`s with an explicit `done` value; the server stamps `updatedAt` and the last write per item wins, so two devices on one role converge.
- Every change is pushed over SSE to the dashboard and other devices on the same role.
- On reconnect, clients refetch the current run. There is no offline queue; writes fail visibly when the connection is down.

## 8. Run lifecycle

1. Scheduler creates `services` from rules (e.g. every Sunday 9:00, 11:00) a configurable number of days ahead.
2. On service creation, a `run` per active role is created pinned to the current published `templateVersion`. A role added later gets its run lazily the first time it is opened or listed.
3. Runner shows the run whose service is live, or the next within a configurable window (default: 12h before start through 6h after end).
4. Dashboard computes status from run state and time thresholds.
5. A service closes manually, or automatically N minutes after its end (setting, default 180). Closed runs are read-only and feed the Recap.
6. An admin can reopen a closed service or a single run. Reopening sets the service back to `live` with `reopenUntil` (setting, default 6 hours), so kiosks show the run again; after that it auto-closes. Reopening is audit-logged.
7. Template edits only affect future runs, never past ones.

## 9. Self-hosting and settings

- `docker compose up`: `runbook` (Node 26 app serving API plus built web) and `mongo`.
- One volume: `/data` holds uploads and generated secrets. Nothing else is stateful besides Mongo.
- **Environment variables are limited to bootstrap only:** `MONGO_URL`, `DATA_DIR` (default `/data`), `PORT`. Everything else is managed in the web UI.
- **First run:** a setup wizard creates the first admin, church name, timezone, and public URL. The session secret and signing keys are generated and stored in `/data`.
- **Settings in the UI (stored in Mongo):** church name and branding, timezone, public URL, service window and default service length, auto-close and reopen windows, kiosk idle timeout, Attention thresholds, session length, upload size limits and per-link upload quota, pairing-code expiry, data export.
- Needs HTTPS in front (Caddy/Traefik/Cloudflare Tunnel) for the PWA and iPad app.
- Backup: `mongodump` plus the `/data` folder. A one-click backup download in Settings is a stretch goal.
- **Admin password reset (no email in v1):** run `docker compose exec runbook node cli reset-password <email>` on the server. Email (SMTP or a provider like Postmark) is a v2 item.
- **iPad app:** one generic app published on the App Store (source also open). It has no server baked in: on first launch the user enters their server URL (or scans a QR code from Settings), then enters the pairing code. The URL is stored with the device token in Keychain and can be changed from a hidden admin gesture or by unpairing.

## 10. Security and privacy

- Device tokens: 256-bit random, stored hashed, revocable, scoped to their station's roles; rate-limited.
- Role-link slugs: 128-bit+ random, stored as-is (they must be shown in the admin UI), revocable and rotatable, scoped to one role. They are public bearer links, so each has its own rate limit and upload quota, and slugs are redacted from logs.
- Every runner request checks that the target run's role is within the credential's roles.
- Admin passwords: argon2id; sessions: httpOnly, SameSite=Lax cookies; CSRF protection on admin mutations.
- Public role pages never expose other roles, reports from others, or admin data.
- Uploads: type and size limits, images re-encoded (strips EXIF/GPS), stored in `/data/uploads` outside the web root.
- Audit log for template publishes, device pair/revoke, link rotation, report resolutions, reopens, and user changes.

## 11. Testing

- Contract: Zod schemas are the source of truth; OpenAPI snapshot test fails on unintended changes.
- Server: Vitest with `mongodb-memory-server`; concurrency tests (simultaneous item updates converge, reopen/close rules).
- Web: Vitest plus Playwright for kiosk-style and admin flows.
- Time: unit tests that services and deadlines keep their local strings across daylight-saving boundaries, that `nowLocal` conversion is correct for several timezones, and that nothing in payloads or exports carries a UTC offset for service times.
- iOS: XCTest for the API client and connection handling; UI tests for pairing, check flow, and photo report.

## 12. Milestones

1. **M1 Foundation**: monorepo, contract package, auth and users, roles/templates CRUD, Mongo models, compose. **Spike first:** confirm the Zod → OpenAPI → swift-openapi-generator pipeline works on a few real endpoints before building more.
2. **M2 Runner and web**: services and runs, public role page (PWA), checklist UX, SSE.
3. **M3 Dashboard**: live view, Attention, Recap, reports inbox, Tips.
4. **M4 Training and admin polish**: training tab, links/QR, devices, export, scheduler.
5. **M5 iPad app**: server URL entry, pairing, stations and role switcher, checklist UI, photo reports, kiosk mode, TestFlight, then App Store (demo server for review).
6. **M6 Hardening**: security review, docs, seed demo data, v1.0.

## 13. v2 backlog

- Talk-it-out voice capture to checklist (speech-to-text plus LLM formatter).
- Imports: Notion page link, Google Docs, markdown.
- Email (SMTP or Postmark): password reset, weekly digest, report alerts.
- Offline support for the iPad app and role pages (local store plus queued writes).
- Multi-campus UI and cross-campus rollup.
- Planning Center link-out (show who's scheduled; read-only).
- Push notifications in the iPad app (APNs). Web push shipped in v1 (4.6).
- Multi-instance deployment (Mongo change streams).
- Non-Sunday event guides (VBS, midweek).
- Optional hosted multi-tenant mode.

## 14. Decisions from review

1. Native SwiftUI iPad app stays (not Capacitor).
2. Per-item deadlines: yes (see 4.1).
3. Report photos: in v1.
4. Closed services and runs can be reopened by an admin.
5. Name stays **Runbook** for now.
6. Settings live in the web UI; env vars are bootstrap only.
7. Uploads go to a local `/data` folder, no S3.
8. Node 26 and latest stable libraries; no offline support in v1.
9. No SMTP/email in v1.
10. The iPad app is a single generic app; users enter their server URL on first launch.
11. An iPad is a station with one or more roles; multi-role stations switch roles and remember the last one.
12. Multiple equal admins; admins are added with a temporary password (no email).
13. Single-server-instance in v1.
14. Own terminology: Attention, Tip, Recap.
15. Service times are floating local-time strings, not UTC; the campus timezone is only used to compute `nowLocal`.

## 15. Mockup coverage

The mockups (canvas) match v0.4. Admin: Dashboard, Services, Checklist editor, Training, Reports, Stations and links, Users, Settings. Role views: iPad station (with role switcher) and Phone (report sheet). Not mocked: first-run setup wizard, login and forced password change, empty states, service/role-link detail dialogs.
