# Implementation Plan: InLine

Source of truth: `task.md` (+ Supabase ADDENDUM), `requirements.md`, `design.md` (rev 3). Section numbers like "design 8.2" refer to design.md; implement those sections faithfully, do not redesign. All paths absolute under `c:/akash-workspace/InLine`. Do NOT commit. Never print, log, copy or echo the `DATABASE_URL` value from `.env` (do not `type`/read `.env`; read only `.env.example`).

## 0. Cross-cutting rules

- Windows/cmd, pnpm 9 monorepo, packages stay named `api` and `web`. Run commands with `pnpm --filter api ...` / `pnpm --filter web ...`.
- Pin new deps with `pnpm add -E`. `@angular/service-worker` and `@angular/build` at exactly the installed `@angular/core` version (design 2).
- Each slice must leave `pnpm --filter api build` (and, from slice 5, `pnpm --filter web build:prod`) green.
- Slice order is by dependency: 1 -> 2 -> 3 -> 4 -> (7 API part needs 3) -> 5 -> 6 -> 8.
- `.env.example` is already updated and may only be EXTENDED (append lines, never remove or rewrite). Existing names win: `DATABASE_URL`, `DATABASE_SSL`, `DATABASE_POOL_MAX`, `CLIENT_URL`, `CORS_ORIGIN`, `RATE_LIMIT_*`, `BCRYPT_ROUNDS`, `LOG_LEVEL`, `JWT_*`. The stale Google/GitHub OAuth lines stay in the file (extend-only rule); README notes they are unused. Append: `DATABASE_SCHEMA=inline`, `TEST_DATABASE_URL`, `ALLOW_REMOTE_DB_WRITES=false`, `PUBLIC_WEB_URL`, `JWT_REFRESH_SECRET`, `ENTRY_TOKEN_ENC_KEY`, `VAPID_*`, `NOTIFICATION_CONSOLE`, `SUPPORTED_LOCALES`, `DEFAULT_PHONE_COUNTRY_CODE`, `REFRESH_REUSE_GRACE_SECONDS`, jobs/limits vars (design 14.3), all with placeholders only.
- Where design 3.3/14.x say `DB_SSL`, `DB_POOL_MAX`: use the `.env.example` names `DATABASE_SSL`, `DATABASE_POOL_MAX` (pool default 5). `PUBLIC_WEB_URL` defaults to `CLIENT_URL` if unset only in dev.

## 0.1 Supabase reconciliation (applies to slice 1 and every verification)

| Topic | Decision |
|---|---|
| Schema | All tables, `migrations` table and indexes live in schema `inline` (`DATABASE_SCHEMA`, default `inline`). Never `public`. |
| TypeORM wiring | One config function used by app, `data-source.ts`, migrate, seed, tests: `type: 'postgres'`, `url: DATABASE_URL`, `schema: <schema>`, `migrationsTableName: 'migrations'`, `synchronize: false`, `extra: { max: DATABASE_POOL_MAX, options: '-c search_path=<schema>' }`. Hand-written migration SQL uses unqualified names (resolved via search_path), so the same migrations run unchanged in `inline` and in a test schema. |
| Schema bootstrap | `migrate.ts` runs `CREATE SCHEMA IF NOT EXISTS "<schema>"` (identifier validated against `^[a-z_][a-z0-9_]{0,40}$`, quoted) BEFORE `runMigrations`, because TypeORM creates its migrations table in that schema. |
| Revoke anon/authenticated | Migration 1 (`InitialCore`) runs a guarded `DO $$ ... $$` block: `IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon')` then `REVOKE ALL ON SCHEMA <s> FROM anon, authenticated; REVOKE ALL ON ALL TABLES/SEQUENCES/FUNCTIONS IN SCHEMA <s> FROM anon, authenticated; ALTER DEFAULT PRIVILEGES IN SCHEMA <s> REVOKE ALL ON TABLES FROM anon, authenticated` (guarded so local Postgres without those roles works; schema name taken from `current_schema()`). No superuser features; ids use built-in `gen_random_uuid()`; no extensions required. Migration 1 `down()` leaves the schema in place (only `migrate.ts down` of the last migration is supported; schema drop is test-helper only). Backstop in README: do not add `inline` to Supabase "Exposed schemas". RLS not used (design D-A8).
| Connection | Direct `db.<ref>.supabase.co:5432` or Supavisor SESSION pooler on 5432. Port 6543 is refused: config validation fails with a clear message when the URL port is 6543 (without printing the URL). README documents IPv6-only direct hosts and the session pooler as IPv4 fallback. Pool max 5. |
| SSL | `DATABASE_SSL=true` -> `ssl: { rejectUnauthorized: false }`; optional `DATABASE_SSL_CA` (file path) switches to CA verification. Local docker/embedded uses `false`. |
| Secret hygiene | One helper `describeDb(url)` returns only `host-class` (supabase / local) and port; used by every log/error path. No log, error, test output or doc ever contains the URL, user or password. |
| Remote-write guard | `migrate.ts`, `seed.ts` and the integration-test helper refuse to run if the target host matches `*.supabase.co` / `*.supabase.com` unless `ALLOW_REMOTE_DB_WRITES=true` is set. The implementer must NOT set it. Seed additionally refuses `NODE_ENV=production`. |
| Tests | `TEST_DATABASE_URL` (local docker or embedded Postgres, never the Supabase URL by default). `test/db.ts` creates schema `inline_test_<random8>`, runs migrations into it (search_path set the same way), and `DROP SCHEMA ... CASCADE` in teardown (also on failure). If only Supabase exists, the implementer stops and sends a `warning` to ask the user (task ADDENDUM). |
| Local alternative | `docker-compose.yml` `postgres:16` service (profile-free) and `apps/api/scripts/dev-pg.mjs` (embedded-postgres, port 54329) as the fallback ladder in design 16.3. Local `DATABASE_URL` for docker/embedded is supplied via shell env for the verification run so `.env` is never edited or read. |
| Not used | Supabase Auth, SDK, PostgREST. |

## Slice 1: DB + auth/tenancy

Create/adapt:
- Root: `package.json` (rename `inline`, engines, scripts per design 14.4, `clean` -> `scripts/clean.mjs`), `.gitignore` additions, `.env.example` (extend only), `docker-compose.yml` (postgres:16 + healthcheck + volume, `inline-*` names, `env_file: .env` + override block, design 14.1).
- `apps/api/package.json`: remove mongoose, @nestjs/mongoose, google/github passport; add typeorm, pg, @nestjs/typeorm, @nestjs/schedule, jest/ts-jest/supertest, etc. (design 1.1). `tsconfig.build.json`, `nest-cli.json`, `jest.config.js`, `jest.int.config.js`.
- `apps/api/src/config/` (configuration.ts, env.validation.ts incl. port-6543 refusal and secret checks, design 6.1), `database/` (`typeorm.config.ts`, `data-source.ts`, `migrate.ts`, `migrations/` x3: `InitialCore` (tenant, notification_setting, branch, app_user, refresh_token, error_log + schema revokes), `QueueEngine`, `NotificationsAndJobs`; all tables per design 3.2 with composite tenant FKs, named constraints), `common/` (decorators incl. `@TenantId`, `tenancy/tenant-scoped.repository.ts`, `architecture.spec.ts`, `clock`, `util/*`, error codes, ported `HttpExceptionFilter` + interceptors, pino `req` scrub serializer), `auth/` (register creates tenant+owner+default branch; login/refresh rotation with reuse-grace, logout; JwtStrategy loads user from DB; global JwtAuthGuard honoring `@Public`; roles guard with owner/manager/staff/platform_admin), `tenant/`, `user/` (staff CRUD, last-owner protection), `branch/`, `health/`.
- Entities for all 3 migrations are created in this slice so the migration/entity drift test can cover them; queue/entry/notification/job entities are mapped here but their services come later.
- Delete: `auth/strategies/google.strategy.ts`, `github.strategy.ts`, `user/schemas/*`, `common/schemas/error-log.schema.ts`, refresh-token guard/strategy (design 2).

Key decisions: design 3.x, 4, 5, 6 as written; Supabase table above overrides connection/SSL/schema details; hand-written SQL migrations (no `migration:generate`).

Verify:
- `pnpm install`, `pnpm --filter api build` exit 0.
- `pnpm --filter api test` (unit: config validation incl. 6543 refusal and no-URL-in-output, phone/slug/token utils, scrubUrl, pino serializer, architecture spec).
- `pnpm --filter api test:int` against LOCAL Postgres (`TEST_DATABASE_URL`): `migrations.int-spec.ts` (up, no-op rerun, revert x3, up; runs in `inline_test_*`; asserts no table in `public`; asserts revoke block is skipped cleanly when roles absent and, in a second case, applied when test creates dummy `anon` role then drops it), `tenancy.int-spec.ts` auth/staff/branch parts, `auth-roles.int-spec.ts`.

## Slice 2: Queue engine

Create (pure, no Nest/TypeORM imports): `apps/api/src/engine/{types,state-machine,positions,eta,approaching,index}.ts`, `strategy/{queue-strategy,fcfs.strategy,strategy-registry}.ts` with `.spec.ts` for each (design 8.1, 16.2 engine list). Then `queue/` (queue, catalog-service, resource entities+services+controllers, `qr.service`, slug/prefix rules and `LIMIT_*` guards, hard delete transaction, design 7.1/7.1.1), `entries/queue-lock.repository.ts`, `queue-operations.service.ts` (join, call-next with `FOR NO KEY UPDATE`, recall, skip, cancel, start, serve, no-show, restore, add-manual, anonymise; queue-first lock order; ticket counter upsert; design 8.2, 12), `queue-read.service.ts`, `entry-token.service.ts`.

Key decisions: `now` injected (Clock); ETA = positions/capacity x blended duration, capacity counts non-archived resources (no rows -> 1, zero active -> null); restore keeps `called_at`; abandonment = cancelled and `call_count=0`.

Verify: `pnpm --filter api test` (all engine specs pass); `pnpm --filter api test:int` -> `queue-flow.int-spec.ts` (concurrent call-next gives distinct entries, queue delete cascade, restore semantics, no-show with injected Clock, anonymise), `join.int-spec.ts`, remaining `tenancy.int-spec.ts` cases.

## Slice 3: API + WebSocket

Create: `entries/entries.controller.ts` (dashboard actions, design 7.1), `public/` (`public.resolver.ts`, public queue/entry controllers, DTOs, `entry-token.throttler.ts`, `AppThrottlerGuard`, `GET /public/locales`, `/public/vapid-key`, public queue summary with `state/nowServing/estimatedWaitMinutes` per design 7.2/7.3), `realtime/{queue-events.bus,realtime.gateway,realtime.broadcaster}.ts` (Socket.IO `/ws`, staff sockets by JWT and queue rooms, customer sockets by entry token; post-commit events; design 10), `main.ts` (helmet with `Referrer-Policy: no-referrer`, trust proxy in prod, cookie-parser, CORS from `CORS_ORIGIN`, ASCII banner, Swagger "InLine API").

Verify: `pnpm --filter api build`; `pnpm --filter api test:int` -> `public-throttle.int-spec.ts`, gateway cases in `tenancy.int-spec.ts` (staff socket for tenant A subscribing to B queue gets NOT_FOUND), a socket test that a customer socket receives `entry:update` after cancel/call.

## Slice 4: Notifications and jobs

Create: `jobs/{job.entity,job-queue,postgres-job-queue,job.resolver,maintenance.sql,job-runner.service}.ts` + `handlers/*` (`queue.evaluate`, `queue.noshow`, `notification.deliver`, `maintenance.cleanup`, `noshow.recover`); `JobQueue` interface (enqueue, claim `FOR UPDATE SKIP LOCKED`, complete, fail, `cancelPendingByEntry`, `cancelPendingByQueue`); two-statement reaper (design 9.5); `@nestjs/schedule` `@Interval` poller and sweeper (disabled via `JOBS_ENABLED=false` in tests); `notifications/` (`notification-channel.ts` interface+token, `channels/web-push.channel.ts` using `web-push` with allow-listed endpoints and AES-GCM `token_enc`, `channels/console.channel.ts`, `notification.service.ts`, delivery handler with backoff/idempotency/410 cleanup); `i18n/` (`i18n.service.ts`, `locales/en.json`); `apps/api/scripts/generate-vapid.js` (root `pnpm vapid:generate`).

Key decisions: Supabase direct/session mode makes `SKIP LOCKED` and advisory/row locks safe (never 6543); web-push disabled with warning if VAPID missing, console channel always available.

Verify: `pnpm --filter api test` (fake third channel, backoff, retry calc, push-endpoint matcher, i18n key parity); `pnpm --filter api test:int` -> `jobs.int-spec.ts` (two runners over 50 jobs, reaper cases a/b/c, cancel helpers tenant-safe), `notifications.int-spec.ts`, `system-jobs.int-spec.ts`; `pnpm vapid:generate` prints a key pair.

## Slice 7 (API part, runs after 4): Analytics

Create `analytics/{analytics.sql,analytics.service,analytics.controller}.ts` (design 11): summary, by queue/branch, hourly buckets in tenant timezone, range validation (max 366 days), abandonment and no-show rates. Verify: int-spec cases (served count, avg wait/service, peak bucket, abandonment excludes restored-then-cancelled, tenant A excludes B data, B `queueId` -> 404) via `pnpm --filter api test:int`.

## Slice 5: Angular dashboard

Adapt `apps/web`: `angular.json` and `tsconfig.app.json` edits exactly per design 2 (application builder, service worker, budgets 1.5mb / 6kb-12kb), `package.json` (remove karma/jasmine/devkit builder and `test`/`lint` scripts; add socket.io-client, @angular/service-worker, @angular/build; scripts `build:prod`, `serve:dist`, `check:i18n`), `proxy.conf.json`, `src/favicon.ico`, `src/assets/`, `app.routes.ts` (`/dashboard/**` lazy, `/q/:slug`, `/t/:entryToken` placeholders), auth service/interceptor (no token on public endpoints; 300 ms then 1 s refresh retry; shared in-flight refresh), login, business-registration component, dashboard shell, pages: queues list/setup (services, resources, settings, QR + link), live queue board (waiting rows: cancel/delete only; Called column: skip; one Call next button), add customer, staff, branches, profile/notification settings. Delete: `features/auth/oauth-callback`, `features/admin`, `core/services/admin.service.ts`, `core/models/admin.models.ts`, related routes. Dashboard labels/errors use `| t` (D-A7 rule).

Verify: `pnpm --filter web build:prod` exits 0; output contains lazy chunks for dashboard, join, status.

## Slice 6: Angular customer PWA

Create `core/i18n/{i18n.service,translate.pipe,locales.ts}`, `assets/i18n/en.json`, `manifest.webmanifest` + icons, `ngsw-config.json`, push service worker handler, `features/customer/{join,status}` (mobile-first; join form honoring ask_* flags; status page with live position/ETA over socket plus 10 s poll fallback, cancel, delete my data, enable-notifications prompt, iOS Add-to-Home-Screen hint when iOS Safari and not standalone, vibrate/sound/title-flash fallback), `scripts/check-i18n.mjs`, `scripts/serve-dist.mjs` (static + SPA fallback, ngsw headers), `nginx.conf` (SPA fallback for `/q`,`/t`,`/dashboard`, WS proxy, token-masking log map, no-store for `ngsw*`/manifest, `Referrer-Policy`), Dockerfiles for api and web (node:22-alpine, workspace/.npmrc copies, `dist/web/browser`).

Verify: `pnpm --filter web check:i18n` and `pnpm --filter web build:prod` exit 0; `dist/web/browser` contains `ngsw.json`, `ngsw-worker.js`, `manifest.webmanifest`.

## Slice 7 (web part): Analytics page

Add `features/dashboard/analytics` (date range, queue/branch filter, KPI tiles, hourly bars in plain CSS/SVG, no chart lib). Verify: `pnpm --filter web build:prod`.

## Slice 8: Seed and docs

Create `database/seed.ts` (design 16.1: Spice Garden and Glow Salon, idempotent, refuses production and remote DB without flag), `apps/api/scripts/{e2e-smoke,dev-pg}.mjs` (devDeps: socket.io-client 4.x same as web, embedded-postgres, jsqr, pngjs, qrcode), README rewrite (Windows setup, Supabase section: dedicated `inline` schema, do not expose it in the Data API, direct/session port 5432 only, SSL, pool size, IPv6 note, local docker alternative, secrets generation, push + iOS note, demo logins, OAuth lines unused), `docs/architecture.md` (outline design 17 plus Supabase schema/connection notes), rebrand strings (`fullstack`, `Full-Stack`, `nestjs-starter`, `Starter`, `Turnly`).

Verify: seed run twice on LOCAL Postgres leaves identical row counts; `docker compose config` valid with a copy of `.env.example` (copy to `.tmp`, delete afterwards); repo greps for mongo/mongoose/brand strings clean (excluding docs history and the extend-only OAuth lines in `.env.example`).

## Design-review checklist resolution

Verified against design.md rev 3 (round-2 findings; `design.md` section 19.1 maps each). Status: all 20 present in the text. Plan actions in brackets.

| # | Verdict | Plan action |
|---|---|---|
| 1 skip on waiting rows | Addressed 13.6 | Slice 5 UI follows: waiting = cancel/delete; Called = skip; one Call next button |
| 2 root scripts vs hoist | Addressed 2, 14.4 | Slice 8 puts scripts in `apps/api/scripts`; only `clean.mjs` in root |
| 3 raw SQL home / JobQueue | Addressed 4, 6.2 | Slices 2 and 4 create `queue-lock.repository.ts`, `cancelPendingByEntry/ByQueue`; architecture spec matches `.query(`/`createQueryRunner(`/`InjectRepository(`/`getRepository(`; filter on allow-list |
| 4 reaper vs unique index | Addressed 9.5 | Slice 4 implements two-statement reaper + 3 int cases |
| 5 queue hard delete FKs | Addressed 7.1 | Slice 2 delete transaction; 409 `HAS_REFERENCES` |
| 6 customer-visible fields | Addressed 7.2, 7.3 | Slice 3 implements exact definitions |
| 7 tokens in logs | Addressed 6.2, 14.2 | Slice 1 pino serializer + spec; Slice 6 nginx map; Final verification greps logs |
| 8 compose env | Addressed 14.1 | Slice 1 `env_file: .env` + override of DATABASE_URL host, NODE_ENV, PORT; README notes secrets generation |
| 9 refresh retry timing | Addressed 5.3 | Slice 5 implements 300 ms / 1 s |
| 10 service-worker version | Addressed 2 | Slice 5 pins to core version |
| 11 web scripts | Addressed 2 | Slice 5 removes `test`,`lint` |
| 12 tsconfig.app.json | Addressed 2 | Slice 5 adds files/include unconditionally |
| 13 budgets | Addressed 2 | Slice 5 |
| 14 engines.node | Addressed 1.1, 2 | Slice 1 |
| 15 e2e entry counts | Addressed 16.4 | Slice 8 smoke script uses E1..E5 as written |
| 16 QR decode | Addressed 16.4 | Slice 8 jsqr+pngjs |
| 17 validation gaps | Addressed 3.2, 7.1.1, 8.2 | Slices 1/2 implement named constraints, ASCII prefix, phone rules, capacity CHECK, `business_date` rule |
| 18 hard caps | Addressed 7.1.1 | Slice 2 `LIMIT_*` env guards (100/500/200/500) |
| 19 engine/analytics edges | Addressed 3.2, 8.1, 8.2, 9.5, 11 | Slices 2/4/7 |
| 20 dashboard i18n | Partially (D-A7 deviation recorded) | Accept. Slice 8 docs list backlog line; `GET /public/locales` single source. No change to design |

New gaps found in this reconciliation (resolved here, not in design.md): (a) design names `DB_SSL`/`DB_POOL_MAX` but `.env.example` already has `DATABASE_SSL`/`DATABASE_POOL_MAX`: use the latter. (b) design had no schema isolation or anon/authenticated revoke: section 0.1. (c) design test helper isolates by schema but not against the Supabase host: remote-write guard. (d) `CLIENT_URL` in `.env.example` vs design's `PUBLIC_WEB_URL`: both kept. (e) design allows nothing about port 6543: validation refuses it. (f) extend-only `.env.example` keeps OAuth vars: documented as unused.

## Final verification

Run from repo root, in order; record command + result in each FEAT `findings` and in the final report. Use LOCAL Postgres (docker `docker compose up -d postgres`; if `docker info` fails use `pnpm db:dev-pg`). If neither works, follow design 16.3 ladder and state clearly what was not verified. Do not run migrations/seed against Supabase.

1. `pnpm install` clean; mongo/mongoose/brand-string greps clean.
2. Build both apps: `pnpm build:api` and `pnpm build:web` (exit 0; web output has `ngsw.json`, manifest, lazy chunks).
3. Unit tests: `pnpm --filter api test`, `pnpm --filter web check:i18n`.
4. Migrations: `pnpm --filter api test:int` (migrations suite in `inline_test_*` schema, up/no-op/revert x3/up, schema dropped after) plus `pnpm db:migrate` twice on the local DB (second a no-op), and `pnpm db:migrate:revert` once then up again. Confirm no table in `public`.
5. Seed twice on local DB: counts unchanged.
6. API + WS e2e (design 16.4): start API (`node dist/main.js`) and web (`node scripts/serve-dist.mjs`) as background processes with PIDs saved under `.tmp/`; wait on `/api/health` and `http://localhost:4200/`; run `pnpm e2e:smoke` covering: register business -> create branch/queue/service/resources -> QR decodes to join URL -> public join E1 (name only) and E2 (name+phone) -> customer socket gets position/ETA -> E1 cancel lowers E2 position within 2 s -> approaching notification once -> concurrent call-next calls different entries -> push/console `ready` notification row `sent` and socket shows `called` -> start/serve -> no-show + restore -> analytics (served>=1, averages, peak hour, noShowRate>0) -> customer/staff delete -> staff 403 on queue create. Stop both servers with `taskkill /PID <pid> /T /F` always (even on failure), confirm ports 3000 and 4200 free, stop the DB if started, delete `.tmp`.
7. Log check: API/web logs from the run contain no entry token and no DATABASE_URL value.
8. `docker compose config` valid with a copied `.env.example`.
9. Report as NOT verified: real push on physical iOS/Android, iOS Home Screen install, production HTTPS, real Supabase connectivity/migration (needs user approval and `ALLOW_REMOTE_DB_WRITES`), visual quality on phones.
