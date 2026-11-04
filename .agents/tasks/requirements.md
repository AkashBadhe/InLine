# InLine - Requirements

Source of truth: `.agents/tasks/task.md`. Decisions 1-11 there are fixed and not revisited here.

## 1. Summary

InLine is a multi-tenant SaaS queue manager built on one configurable queue engine. Businesses (restaurants, barbers, salons, clinics for the MVP) run queues from an authenticated Angular dashboard. Customers join through a QR code or link without installing an app or logging in. They watch position and ETA live and get notified through Web Push and in-page WebSocket updates. The stack is NestJS 10, TypeORM and PostgreSQL, with Angular 21 as a PWA. The starter (Mongo-based auth/user app) is adapted, not rebuilt.

### Assumptions (inferred, flag in design review)
- A1. Starter findings: `apps/api` has no test runner (no jest in package.json). The Dockerfiles and `nginx.conf` live under `apps/api` and `apps/web`, not at the repo root. Web has `register` and `oauth-callback` components in addition to those named in the brief. Environment: Node 24, pnpm 9.0.0 and Docker 29.x are present. `psql` is not on PATH. Whether the Docker daemon is running is unverified.
- A2. A "user" is a staff member who belongs to exactly one tenant. Multi-tenant membership for one email is out of scope.
- A3. Tenant slug and queue slug are unique, URL-safe and generated from the name, and the owner can edit them. Queue slug is globally unique, because the public URL is `/q/:slug`.
- A4. Ticket token display format is `<queue prefix>-<zero-padded per-queue daily or running sequence>`, for example `A-012`. Whether the counter resets daily is a queue setting, with daily reset as the default.
- A5. ETA = (positions ahead / active serving resources) x average service duration. Average duration is the configured duration, optionally blended with the observed rolling average. The exact formula is a design decision, but it must be pure and unit tested.
- A6. Entry token is a cryptographically random value of at least 128 bits, URL-safe. It is stored hashed or with a unique index, and it is the only credential for customer endpoints.
- A7. OAuth (Google/GitHub) is optional and not part of the MVP flow. It is kept only if it ports cheaply to Postgres, otherwise it is disabled behind config and documented.
- A8. Web Push uses the `web-push` library with VAPID keys. Push needs a secure context, so localhost is fine for dev and HTTPS is required in production.

## 2. Functional Requirements

### 2.1 Tenancy, auth and staff
- FR-1. `POST` business registration creates a tenant, an owner user and a default branch in one transaction, and returns tokens.
- FR-2. Login, refresh (with rotation) and logout. Access and refresh JWTs carry `tenantId` and `role`.
- FR-3. Roles: `owner`, `manager`, `staff`, with optional `platform_admin`. Owner and manager manage staff, queues and settings. Staff operate queues only. Role checks are enforced in guards.
- FR-4. Staff management: invite or create, change role, deactivate. The last owner cannot be removed or demoted.
- FR-5. Business profile: name, timezone, default locale, contact details, nullable `plan`.
- FR-6. Every business-owned table carries `tenant_id`. Every service query is scoped by the tenant from the authenticated principal, never from client input.

### 2.2 Configuration
- FR-7. Branch CRUD (address, timezone, opening hours optional).
- FR-8. Queue CRUD per branch: name, public slug, ticket prefix, strategy key (`fcfs`), active flag, default locale, and flags asking for service, party size, phone and email. Also no-show grace seconds, approaching threshold (N positions or M minutes), default service duration and a priority-enabled flag.
- FR-9. Service CRUD per queue with duration override. Resource CRUD (generic type: counter, table or provider) with an active/available toggle. The count of active resources feeds the ETA.
- FR-10. Per-business notification settings: enabled types, threshold, channel enablement.
- FR-11. Per-queue QR code (PNG/SVG download) and shareable link for `/q/:slug`.

### 2.3 Customer area (public, no login)
- FR-12. `/q/:slug` (mobile-first): shows queue name, status and current wait. Join form: name (required), phone and email (optional, and shown only if the queue allows them), service and party size when configured, locale selector.
- FR-13. Joining without a phone is fully supported. Join returns an entry token URL and a display token (A-012).
- FR-14. `/t/:entryToken`: live status page with position, ETA, state, now-serving and token. Updates arrive over WebSocket, with a polling fallback on disconnect.
- FR-15. The customer can cancel their entry and can delete their own entry and data from the status page.
- FR-16. Notification prompt: "Enable notifications". On iOS Safari outside an installed PWA, show an "Add to Home Screen" instruction (iOS 16.4+). When push is unsupported or denied, fall back to in-page vibration, sound and title flash while the page is open.
- FR-17. All customer-facing strings come from translation keys (en shipped). The entry stores a customer locale.

### 2.4 Queue engine (pure domain module)
- FR-18. `QueueStrategy` interface with an `FcfsStrategy` implementation. It includes a priority-flag extension point: entries with `priority` > 0 are ordered only if the queue enables it. Without that, ordering is FCFS only.
- FR-19. Entry state machine: `waiting -> called -> serving -> served`, plus `waiting -> cancelled`, `called -> skipped`, `called -> no_show` (after grace timeout), and `skipped/no_show -> waiting` (restore by staff). Illegal transitions are rejected.
- FR-20. Lifecycle timestamps are stored: `joined_at`, `called_at`, `started_at`, `completed_at`, `cancelled_at`, `no_show_at`, plus skipped.
- FR-21. Positions are computed from the strategy and the current waiting set, and are recalculated when an entry is added, removed or moved.
- FR-22. ETA per entry follows A5.
- FR-23. Staff actions: add customer manually, call next (assigns an optional resource), recall, skip, cancel, start serving, mark served, restore, and delete customer record. Concurrent calls to "call next" must never call the same entry twice (transaction with row lock or an equivalent atomic update).
- FR-24. Live dashboard: waiting list and stats pushed over WebSocket, scoped to the tenant and queue room.

### 2.5 Notifications
- FR-25. `NotificationChannel` interface. Shipped channels: `web-push` and `console` (dev log). Adding WhatsApp or SMS later means adding a channel class only, with no engine changes.
- FR-26. Types: `joined`, `approaching`, `ready`. Text comes from translation keys by the entry's locale.
- FR-27. A `notification` table records channel, type, status (`pending`, `sent`, `failed`, `skipped`), attempts and last error. A unique key on (entry, type, channel) gives idempotency.
- FR-28. Retries use exponential backoff with a max attempt count. Expired or gone push subscriptions (HTTP 404/410) are removed and the notification is marked `failed` without retry.
- FR-29. Push subscription is stored per entry, with no login, via a token-authenticated endpoint. VAPID public key is served to the client.
- FR-30. Entries without a phone use only web push and in-page delivery.

### 2.6 Background work
- FR-31. A Postgres `job` (outbox) table plus a `@nestjs/schedule` poller sits behind a `JobQueue` interface (enqueue, claim, complete, fail) that BullMQ could replace later. Claiming uses `FOR UPDATE SKIP LOCKED`, so overlapping runs are safe.
- FR-32. Jobs cover: approaching-check, no-show grace expiry and notification delivery with retry.

### 2.7 Analytics
- FR-33. Metrics by queue and branch over a date range: total served, average wait (joined to called), average service duration (started to completed), peak hours histogram (by tenant timezone), abandonment rate (cancelled before called, divided by joined) and no-show rate. A dashboard page presents them.

### 2.8 Data retention and deletion
- FR-34. No auto-expiry. Deleting a customer entry (staff or customer) removes personal data (name, phone, email, push subscriptions, notifications). Aggregate analytics must still work. Design to decide between hard delete with anonymised timestamp rows and a retained anonymised record.

### 2.9 Starter rebrand
- FR-35. Rename to InLine in package names, titles, README, docker container and network names, and branding strings.

## 3. Non-Functional Requirements
- NFR-1. Security: bcrypt passwords, helmet, throttling (tighter on public join and register endpoints), DTO validation (`whitelist`, `forbidNonWhitelisted`), no secrets in the repo, VAPID private key only in env.
- NFR-2. Privacy: entry tokens are unguessable. Public endpoints never return other customers' names or phones. The public view shows only the requester's own data and aggregate counts.
- NFR-3. Isolation: a tenant-isolation test proves that tenant A cannot read or mutate tenant B data through any service or controller path.
- NFR-4. DB: TypeORM migrations are the only schema mechanism outside dev, with `synchronize` false. Indexes exist on (tenant_id, ...) foreign keys, entry token, queue slug and the (queue_id, status, joined_at) ordering path. Consistent UTC timestamptz.
- NFR-5. Performance: join and status endpoints respond in under 200 ms p95 at 50 concurrent users on a dev machine (informal check). WebSocket fan-out is per queue room.
- NFR-6. Reliability: the scheduler survives restarts, because all state is in Postgres. Jobs are idempotent.
- NFR-7. Testability: the engine, strategy, ETA and state machine have no Nest or DB dependency and are unit tested. Add jest to `apps/api` (absent in the starter).
- NFR-8. i18n: key-based translation files per locale. Adding a language means adding a JSON file and an enabled-locale entry only.
- NFR-9. PWA: web manifest, service worker (push and basic shell caching), installable, mobile-first layout, accessible form controls, and sufficient contrast.
- NFR-10. Observability: pino structured logs. Error-log persistence is ported to Postgres, and notification and job failures are logged.
- NFR-11. DX on Windows: all commands work in cmd and PowerShell. Root scripts must not rely on unix `rm -rf` (the starter `clean` script does).
- NFR-12. Pinned dependency versions for new packages.

## 4. Starter Inventory and Decisions

| Piece | Decision | Notes |
|---|---|---|
| Root `package.json` | Adapt | Rename to `inline`. Fix keywords (drop mongodb). Replace unix `clean`. Add scripts: `db:migrate`, `db:seed`, `vapid:generate`, `test`. |
| `pnpm-workspace.yaml` | Keep | `apps/*`. Optionally add `packages/*` if the design shares types. |
| `.env.example` | Adapt | Remove Mongo vars. Add `DATABASE_URL` or `POSTGRES_*`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `PUBLIC_WEB_URL`, scheduler and default-locale vars. |
| `docker-compose.yml` | Adapt | Replace `mongodb` with `postgres:16` plus healthcheck and volume. Rename containers and network to `inline-*`. Pass the DB vars to the API. Add a migrate step. |
| `README.md`, `LICENSE`, `.gitignore`, `.npmrc` | Adapt/Keep | Rewrite README for InLine and Windows. Keep the rest. |
| Dockerfiles, `apps/web/nginx.conf` | Adapt | Rename. Nginx needs SPA fallback for `/q`, `/t` and `/dashboard`, a WebSocket proxy, and correct `ngsw`/service-worker caching headers. |
| API `main.ts`, config, `app.module.ts` | Adapt | Swap Mongoose for TypeORM `forRootAsync`. Add `ScheduleModule`, WebSocket adapter and a validation pipe. Config adds the DB, VAPID and scheduler namespaces. |
| `ConfigModule`, nestjs-pino, helmet, throttler, swagger | Keep | |
| `HttpExceptionFilter`, logging and transform interceptors | Keep | The filter's error-log write is ported to the TypeORM entity. |
| `@Public`, `@CurrentUser`, `roles.decorator`, `roles.guard`, `jwt-auth.guard` | Adapt | The principal gains `tenantId`. Roles become owner/manager/staff/platform_admin. Add a `@TenantId()` decorator. |
| `auth.service`, `auth.controller`, DTOs | Adapt | Replace `@InjectModel` with TypeORM repositories. Registration creates a tenant and owner. Refresh tokens should be stored hashed (the starter stores them raw). |
| JWT and refresh strategies and guards | Adapt | Include tenant and role claims. Look up the user via Postgres. |
| Google and GitHub OAuth strategies | Delete or disable | Per A7. They have no tenant-onboarding semantics. Removing them reduces risk. The design review decides. |
| `user` module, schemas | Adapt | Mongoose schemas become TypeORM entities (`User`, `RefreshToken`) with `tenant_id`. Drop the OAuth `provider` fields if the strategies are dropped. |
| `common/schemas/error-log.schema.ts`, `logs.controller` | Adapt | Becomes a TypeORM `ErrorLog` entity. The controller is restricted to platform admin or tenant owner. |
| `app.controller/service` | Adapt | Keep as the health endpoint. |
| Web `app.config`, `app.routes` | Adapt | Add public `/q/:slug` and `/t/:entryToken` routes. Move the dashboard under `/dashboard/**` with child routes. Update the `''` redirect (a marketing or landing page, or redirect to `/dashboard`). |
| Web `auth.service`, `auth.interceptor`, auth/role guards | Adapt | Tenant-aware user model and new roles. The interceptor must not attach tokens to public endpoints. |
| Login and register components | Adapt | Register becomes business registration (business name, owner details). Rebrand. |
| `oauth-callback` component | Delete | Tied to the OAuth decision (A7). |
| `admin` component and `admin.service` / `admin.models` | Delete or repurpose | Platform-admin is optional. The default is to delete it and its route. |
| `dashboard` component | Replace | Becomes the business dashboard shell and child pages. |
| `not-found`, `unauthorized` components | Keep | |
| `environments/*` | Adapt | API base URL, WebSocket URL and VAPID public key come from the API at runtime. |
| `angular.json` / `index.html` / `styles.scss` | Adapt | Enable the service worker (`@angular/service-worker`), add the manifest, icons and theme-color. Update the title. |
| Web test setup (karma) | Keep | A minimal customer-flow component test is optional. |

New (not in starter): TypeORM entities and migrations, seed, engine domain module, notification module, jobs module, WebSocket gateway, analytics module, QR generation, PWA assets, i18n files, a VAPID key generation script, jest config, `docs/architecture.md`.

## 5. Risks
- R1. Docker daemon or Postgres may be unavailable. Docker CLI is present but the daemon is unverified, and no local `psql`. Mitigation: try `docker compose up postgres`. Otherwise fall back to pg-mem or an embedded Postgres, and state clearly that real-Postgres migration verification was not done. pg-mem does not support everything (for example `SKIP LOCKED` and some DDL), so a fallback verifies less.
- R2. Web Push on iOS needs an installed PWA and HTTPS. Real push delivery on physical devices cannot be verified here. Only subscription creation and server-side send, using a mocked or log channel, can be verified.
- R3. Angular 21 is very new. Check compatibility of `@angular/service-worker`, the build builder (`@angular-devkit/build-angular` is in the starter; confirm it is the right builder for v21) and the other libraries.
- R4. Race conditions in "call next" and in position recalculation under concurrent staff actions. Mitigation: row locks or a transaction with `SELECT ... FOR UPDATE`.
- R5. The scheduler on multiple API instances may double-process jobs. Mitigation: `SKIP LOCKED` claims and idempotency keys.
- R6. Tenant leakage through a missed `tenant_id` filter, and public endpoints that accept raw IDs. Mitigation: a central tenant-scoped repository helper or base service, plus the isolation test.
- R7. The delete-versus-analytics conflict (FR-34). Mitigation: anonymise personal fields while keeping the timestamped row, or store aggregates separately.
- R8. Starter quality: refresh tokens stored raw, the unix-only `clean` script, no tests, and `docker-compose.yml` has the obsolete `version` key. Fix as part of the adaptation.
- R9. Scope size. The ordered build priority is: engine and DB, then dashboard and customer flows, then push, then analytics and PWA polish.
- R10. Time-based features (approaching ETA, grace timeout) need a controllable clock to be testable. The engine takes `now` as input.
- R11. The WebSocket public room could leak data. Customer sockets authenticate with the entry token and join only their entry room, and a public queue-summary room carries aggregate data only.

## 6. Acceptance Criteria

### SC-1. Both apps build cleanly
- AC-1.1. `pnpm install` succeeds with no mongoose, @nestjs/mongoose or Mongo env references left (`grep -ri mongo` over source, compose and `.env.example` returns nothing except historical notes in the docs).
- AC-1.2. `pnpm --filter api build` exits 0 with no TypeScript errors.
- AC-1.3. `pnpm --filter web build:prod` exits 0, and the output contains the service worker, manifest and `/q`, `/t`, `/dashboard` lazy routes.
- AC-1.4. `pnpm --filter api test` runs jest and passes.

### SC-2. Migrations run on Postgres
- AC-2.1. With `docker compose up -d postgres`, `pnpm db:migrate` applies all migrations to an empty database and exits 0. Running it a second time is a no-op.
- AC-2.2. `pnpm db:migrate:revert` (or equivalent) reverts the last migration without error.
- AC-2.3. The app boots with `synchronize=false` and no pending migrations.
- AC-2.4. `pnpm db:seed` creates a demo restaurant (party-size and service asked, several resources) and a demo salon or clinic (different config: services with distinct durations, phone required or optional differently), each with an owner login documented in the README. The seed can be re-run without duplicates.
- AC-2.5. If Docker or Postgres is unavailable, the final report says so explicitly and lists exactly what was verified through the alternative approach and what was not.

### SC-3. End-to-end flow
- AC-3.1. Register a business via the API or UI and receive tokens. A tenant, owner and default branch exist.
- AC-3.2. Create a branch, queue (with slug) and service. `GET` of the queue QR returns a valid PNG or SVG that encodes the `/q/:slug` URL.
- AC-3.3. Opening `/q/:slug` shows the join form. Joining with name only succeeds and returns a token such as `A-001` and an entry URL. Joining with name and phone succeeds too. A join without a name is rejected with 400.
- AC-3.4. A WebSocket client on `/t/:entryToken` receives position and ETA, and receives an update within 2 seconds after another customer is cancelled or called (position decreases).
- AC-3.5. Staff "call next" calls the first waiting entry in FCFS order. The entry becomes `called` with `called_at` set. A `ready` notification record is created and sent through the log channel (and web push when a subscription exists). The customer's WebSocket receives the state change. Two simultaneous "call next" requests call two different entries, never the same one.
- AC-3.6. Mark served sets `started_at` and `completed_at` and moves the state to `served`.
- AC-3.7. The analytics endpoint and page show total served >= 1, average wait and average service duration computed from the timestamps, and the correct peak-hour bucket.
- AC-3.8. Joined confirmation notification: recorded once on join. The approaching notification fires when the entry crosses the configured threshold (N positions or M minutes), exactly once (idempotency).
- AC-3.9. Not-called entries that miss the grace period become `no_show` through the scheduler. Staff restore returns them to `waiting`. The no-show rate in analytics reflects this.
- AC-3.10. Customer cancel and delete work from the status page. After delete, the token URL returns 404 and no personal data remains for that entry. Staff delete of a customer record works too.
- AC-3.11. The UI shows the enable-notifications prompt, and the iOS Add to Home Screen hint is shown when the user agent is iOS Safari and the app is not in standalone mode.

### SC-4. Design-decision conformance
- AC-4.1. Unit tests cover: FCFS ordering, the priority-flag extension point (on and off), ETA (resources 1..n, zero active resources, service durations), the state machine (all legal and illegal transitions), and the position recalculation after cancel, skip and restore.
- AC-4.2. Tenant isolation test: with two tenants, every read, update and delete service method called with tenant A's context against tenant B's ids returns not-found or forbidden. The same is checked at the HTTP level for at least queues, entries and staff.
- AC-4.3. A `NotificationChannel` unit test shows that a fake third channel can be registered without modifying the engine or the dispatcher.
- AC-4.4. A `JobQueue` interface exists, and the Postgres implementation is the only one registered. The claim uses `SKIP LOCKED`, and a test or integration run shows no double processing.
- AC-4.5. A failed notification retries with backoff up to the max attempts, then is `failed`. A repeated dispatch of the same (entry, type, channel) does not send twice.
- AC-4.6. Adding a locale requires only a new JSON file (documented in `docs/architecture.md`). No customer-facing string is hardcoded in templates or notification code (spot-check by grep).
- AC-4.7. Roles: staff cannot manage staff or queue configuration (403). The last owner cannot be removed.

### SC-5. Deliverables
- AC-5.1. `.env.example` contains Postgres and VAPID vars and no Mongo vars. `pnpm vapid:generate` prints a valid key pair.
- AC-5.2. `docker-compose.yml` defines postgres, api and web with `inline-` names, and `docker compose config` validates.
- AC-5.3. README covers Windows setup (prerequisites, install, env, Postgres through Docker, migrate, seed, run, test, VAPID, iOS PWA note) and uses the InLine name.
- AC-5.4. `docs/architecture.md` covers the data model, tenancy, strategy and channel extension points, outbox and scheduler, i18n, future consumer-platform hooks (for example a public discovery flag on the queue/branch, geo columns reserved, a customer identity separate from entries), and the iOS limitation.
- AC-5.5. No file in the repo says "Turnly" or uses the starter name, except where documented history needs it. Nothing is committed.

### SC-6. Verification report
- AC-6.1. The final report lists what was verified, with commands and results, and what was not. At minimum it names these as not verified: real push delivery on physical iOS and Android devices, and production HTTPS behavior.

## 7. Out of Scope
- WhatsApp and SMS delivery (only the channel extension point). Billing, plans and payments. Redis and BullMQ. Table/party-size-aware and appointment strategies (party size is only captured). Consumer discovery app and geo search. Languages other than English (only the structure). Multi-tenant membership per user. Customer login or accounts. Native mobile apps. Email delivery.
