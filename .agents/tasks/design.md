# InLine - Technical Design

Inputs: `.agents/tasks/task.md` (decisions 1-11 are fixed) and `.agents/tasks/requirements.md` (FR/NFR/AC numbering is referenced below). This is revision 3, written against `design-review.md` (20 findings of review round 2; the 21 findings of round 1 were resolved in revision 2 and their notes are kept in section 19). Section 19 maps every finding to its resolution. No code is written in this step.

## 1. Overview

InLine is a pnpm monorepo with two apps. `apps/api` is NestJS 10 on PostgreSQL 16 through TypeORM 0.3. `apps/web` is Angular 21 built as a PWA. The starter's cross-cutting plumbing (config, pino, helmet, throttler, swagger, exception filter, response wrapper, `@Public`, `@CurrentUser`, roles guard, JWT access and refresh flow) is kept and adapted. Its persistence layer (Mongoose), its OAuth strategies and its single-tenant user model are replaced.

Three ideas carry the design:

1. **One pure queue engine.** `apps/api/src/engine` has no Nest or TypeORM imports. It holds the state machine, the `QueueStrategy` interface with the FCFS strategy, position calculation and the ETA simulation. Services load rows, call the engine with an explicit `now`, and persist the result. Industries differ only in queue configuration (services, resources, ask-flags, thresholds), never in code.
2. **Tenancy is enforced in three layers.** (a) The authenticated principal carries `tenantId`, and controllers never accept it from input. (b) Services touch the database only through `TenantScopedRepository`, whose every method takes `tenantId`. (c) The schema uses composite foreign keys `(tenant_id, parent_id)`, so a child row cannot point at another tenant's parent even if application code has a bug.
3. **Everything asynchronous is a row in Postgres.** Notifications, approaching checks and no-show timers are rows in `job` and `notification`, processed by an in-process poller behind a `JobQueue` interface. Real-time updates are emitted after commit through an in-process event bus to a Socket.IO gateway.

### 1.1 Locked technology stack

| Area | Choice |
|---|---|
| Runtime / package manager | Node `^20.19.0 || ^22.12.0 || >=24.0.0` (the ranges Angular 21 supports; root `engines.node` is exactly this string because `.npmrc` has `engine-strict=true`; Node 24 present locally), pnpm 9 workspace. Workspace package names stay `api` and `web`, so every `pnpm --filter api\|web ...` command in the requirements ACs works unchanged. |
| API | NestJS 10, Express platform, TypeScript 5 (existing `tsconfig`, `strictNullChecks` stays off as in the starter) |
| DB / ORM | PostgreSQL 16, `typeorm` 0.3.x, `@nestjs/typeorm` 10, `pg`, `typeorm-naming-strategies` (SnakeNamingStrategy) |
| Realtime | `@nestjs/websockets` 10 + `@nestjs/platform-socket.io` 10 + `socket.io` 4 (server), `socket.io-client` 4 (web, and an api devDependency for the e2e script, pinned to the same exact 4.x version in both packages) |
| Scheduling | `@nestjs/schedule` 4 (`@Interval`), no Redis, no BullMQ |
| Push | `web-push` 3.6 (VAPID), Angular `@angular/service-worker` (`SwPush`) |
| QR | `qrcode` 1.5 |
| Auth | existing `@nestjs/jwt`, `passport-jwt`, `bcrypt`. Google and GitHub strategies are removed. |
| Tests (api) | `jest` 29, `ts-jest` 29, `supertest`, `@types/jest`, `@types/supertest`, `pg-mem` (fallback only), `embedded-postgres` (optional, only if Docker is unavailable), `socket.io-client` (e2e script), `jsqr` and `pngjs` (QR decode check, 16.4). All are api devDependencies. Jest configs are defined in 16.2. |
| Tests (web) | No karma and no browser-based unit tests in this scope. The web i18n parity check is a plain Node script (16.2). Web behaviour is verified by the build, the e2e smoke script and the manual checklist. |
| Web | Angular 21 standalone components, signals, zone.js kept, `@angular/service-worker`, `socket.io-client`, own signal-based i18n service (no ngx-translate) |

All new packages are installed with `pnpm add -E`, so the resolved version is pinned in `package.json`. Existing `^` ranges are left alone except where a package is removed.

The web builder changes from `@angular-devkit/build-angular:browser` to `@angular/build:application` (esbuild). It is the supported builder for Angular 21 and handles `serviceWorker` natively. The exact `angular.json` and `package.json` edits are listed in section 2 (the `apps/web/angular.json` row). Output moves to `dist/web/browser`, so the web Dockerfile copy path changes. If `ng build` still rejects the configuration after those edits, the implementer reports it and does not silently go back to `browser`.

### 1.2 Assumptions (in addition to requirements A1-A8)

- D-A1. A single timezone per tenant (`tenant.timezone`, IANA name) governs business dates, peak hours and analytics ranges. Branches have no timezone column.
- D-A2. `platform_admin` is not built. The role enum is `owner | manager | staff`. The starter's `admin` component, `admin.service` and `/admin` route are deleted, and `GET /logs` becomes owner-only and tenant-scoped. This resolves the "platform admin optional" question.
- D-A3. Phone numbers are normalised to E.164 with a light rule, not libphonenumber. See 8.2. Delivery over SMS or WhatsApp is out of scope, so the phone is stored as contact data only.
- D-A4. Customers never authenticate. The entry token is the only credential. Staff-created entries also get a token, returned once so staff can show it as a link or QR.
- D-A5. Deletion anonymises a row and never removes it (see 12). This keeps analytics intact and resolves FR-34 and R7.
- D-A6. One API process normally runs. The design is still safe with several, because job claims use `SKIP LOCKED` and every mutation takes a per-queue row lock. Socket.IO fan-out is in-memory, so multi-instance deployments need the Socket.IO Postgres/Redis adapter later (documented as a future hook, not built).
- D-A7. Dashboard UI strings are literal English in templates for the MVP. Customer-facing screens and notification texts are fully keyed (see 11). This is the one scoping choice on i18n, and it is listed as backlog.
- D-A8. No Postgres row-level security in the MVP. It adds per-connection `SET` state that fits badly with pooling and TypeORM. It is recorded in architecture.md as a hardening option.
- D-A9. **Deliberate deviation from requirement A3:** A3 lets the owner edit tenant and queue slugs. The design lets the owner edit the **queue** slug (409 `SLUG_TAKEN` on collision) but keeps the **tenant** slug read-only after registration. The tenant slug is not used in any public URL in the MVP (public URLs use the queue slug), so editing it has no user value and would only add a uniqueness path. It is in the backlog.
- D-A10. No duplicate-join guard for public joins. A public caller must not be able to learn whether a phone number is queued (NFR-2), and one phone legitimately joins several people (a parent, a group). Staff-created entries get an advisory `possibleDuplicate` flag only (8.2).
- D-A11. Web unit tests (karma/Chrome) are not part of this scope (review finding 13). The Chrome/Chromium availability on the build machine is unverified and is not needed.

## 2. Repository changes (starter disposition)

| Path | Action |
|---|---|
| root `package.json` | name `inline`; keywords without mongodb; `engines.node` `^20.19.0 || ^22.12.0 || >=24.0.0`; scripts listed in 14.4 (the existing `--filter api` and `--filter web` forms are kept); `clean` replaced by `scripts/clean.mjs` (Node built-ins only, `fs.rmSync`, works on Windows). `clean.mjs` is the **only** file in root `scripts/`: the starter's `.npmrc` has `shamefully-hoist=false`, so a root-level script cannot import any package. Scripts that need packages live in `apps/api/scripts/` (14.4). |
| `pnpm-workspace.yaml` | unchanged (`apps/*`) |
| `.env.example`, `docker-compose.yml` | rewritten (section 14) |
| `README.md` | rewritten for InLine and Windows |
| `.gitignore` | add `.tmp/`, `.pgdata/`, `apps/web/dist`, `apps/api/dist` if missing |
| `apps/api/package.json` | name **stays `api`**; remove `@nestjs/mongoose`, `mongoose`, `passport-google-oauth20`, `passport-github2` and their `@types`; add the packages in 1.1; add scripts in 14.4 |
| `apps/api/tsconfig.build.json` | NEW: extends `tsconfig.json`, excludes `test`, `**/*.spec.ts`, `**/*.int-spec.ts`, `scripts`. `nest-cli.json` gets `"compilerOptions": {"tsConfigPath": "tsconfig.build.json"}`. Without this, adding `test/` would change the output layout to `dist/src/main.js` and break `start:prod`. |
| `apps/api/Dockerfile` | base image `node:22-alpine` in every stage; in every stage that runs `pnpm install`, `COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./` and `COPY apps/api/package.json apps/api/` first (the build context is the repo root, see compose), then install with `pnpm install --frozen-lockfile --filter api...`; the prod stage uses `--prod`; `CMD` as in compose |
| `apps/web/Dockerfile` | same fix: base `node:22-alpine` for the build stage, `COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./` plus `COPY apps/web/package.json apps/web/`, `pnpm install --frozen-lockfile --filter web...`, then `pnpm --filter web build:prod`; the nginx stage copies `/app/apps/web/dist/web/browser` to `/usr/share/nginx/html`. The compose `build.context: .` (repo root) already matches and stays. |
| `apps/web/package.json` | name **stays `web`**; add `socket.io-client`; add `@angular/service-worker` **and** dev dependency `@angular/build`, both installed with `pnpm add -E` at exactly the version of the installed `@angular/core` (read it from `node_modules/@angular/core/package.json`, e.g. `pnpm add -E @angular/service-worker@<that version>`), so the Angular packages never drift; **remove** `@angular-devkit/build-angular`; remove `karma*`, `jasmine*` and `@types/jasmine` dev dependencies (no web unit tests); **remove the `test` (`ng test`) and `lint` (`ng lint`) scripts** because their targets do not exist (the starter has no lint target and the `test` target is deleted); add scripts `serve:dist`, `check:i18n`, `build:prod` |
| `apps/web/angular.json` | **Exact edits:** (1) `build.builder` -> `@angular/build:application`. (2) In `build.options`: rename `main` to `browser` (value `src/main.ts`); keep `index`, `tsConfig`, `polyfills` (`["zone.js"]`), `styles`; set `assets` to `["src/favicon.ico","src/assets","src/manifest.webmanifest"]`. (3) Delete `buildOptimizer`, `vendorChunk`, `namedChunks` and any `commonChunk` wherever they appear (the development configuration included). (4) Production configuration: add `"serviceWorker": "ngsw-config.json"`, keep `budgets`, `outputHashing: "all"`. (5) `serve.builder` -> `@angular/build:dev-server`, `serve.options.proxyConfig` -> `proxy.conf.json`; keep the `buildTarget` form (`web:build:production` / `web:build:development`) as the starter has it. (6) `extract-i18n.builder` -> `@angular/build:extract-i18n`. (7) **Delete the `test` target** (no karma). (8) `outputPath` stays `dist/web`, so the browser bundle lands in `dist/web/browser`. (9) **Budgets** (production configuration): initial `maximumWarning` 1mb, `maximumError` 1.5mb (room for `socket.io-client`); `anyComponentStyle` `maximumWarning` 6kb, `maximumError` 12kb (the starter's 4kb error would fail dashboard components). The starter references `src/favicon.ico` and `src/assets`, which do not exist, so create them. **`tsconfig.app.json` unconditionally gets `"files": ["src/main.ts"]` and `"include": ["src/**/*.d.ts"]`** (the starter file has neither key, so without this every `.ts` under `apps/web` would be compiled). |
| `apps/web/Dockerfile`, `nginx.conf` | adapt (section 14.2) |
| `apps/api` test config | NEW `jest.config.js` (unit) and `jest.int.config.js` (integration), content in 16.2 |
| API files to delete | `auth/strategies/google.strategy.ts`, `github.strategy.ts`, `user/schemas/*`, `common/schemas/error-log.schema.ts`, `auth/guards/refresh-token.guard.ts` and `strategies/refresh-token.strategy.ts` (replaced, see 5.3) |
| Web files to delete | `features/auth/oauth-callback`, `features/admin`, `core/services/admin.service.ts`, `core/models/admin.models.ts`, the `auth/callback` and `admin` routes |
| Brand strings to replace | `fullstack`, `Full-Stack`, `nestjs-starter`, `Starter`, `Turnly` (final grep must return nothing, AC-5.5) |

## 3. Data model

### 3.1 Conventions

- Primary keys are `uuid`, default `gen_random_uuid()` (core since PG 13). TypeORM's data source sets `uuidExtension: 'pgcrypto'` so `@PrimaryGeneratedColumn('uuid')` does not require `uuid-ossp`.
- Enumerations are `varchar` plus a `CHECK` constraint, not Postgres enum types, so adding a value is a one-line migration.
- All timestamps are `timestamptz`. The application sets lifecycle timestamps from an injectable `Clock` (so tests control time). `created_at` and `updated_at` default to `now()`. `updated_at` is maintained by TypeORM `@UpdateDateColumn`.
- Column and table names are snake_case, produced by `SnakeNamingStrategy`. Entity properties are camelCase.
- **Every business-owned table has `tenant_id uuid NOT NULL REFERENCES tenant(id)`**, and its first index column is `tenant_id` unless noted. `tenant` itself is the root. `refresh_token`, `notification`, `push_subscription` and `queue_ticket_counter` all carry NOT NULL `tenant_id`. The **only two exceptions** are `error_log.tenant_id` (errors before authentication) and `job.tenant_id` (system `maintenance.*` jobs), both nullable and documented below.
- **Composite parent keys.** Each parent table declares `UNIQUE (tenant_id, id)`. Child tables declare `FOREIGN KEY (tenant_id, <parent>_id) REFERENCES <parent>(tenant_id, id)`. This is the DB-level guard for the tenancy invariant. Entities do not declare `@ManyToOne` relations (plain uuid columns only), so TypeORM never tries to manage these FKs and joins are written explicitly in query builders.
- Delete behaviour is `ON DELETE RESTRICT` everywhere, except `push_subscription` and `notification` to `queue_entry`, which are `ON DELETE CASCADE` (they are removed by the anonymise operation anyway).

### 3.2 Tables

**tenant**: `id`, `name` varchar(120) not null, `slug` varchar(80) not null unique, `timezone` varchar(64) not null default `'Asia/Kolkata'`, `default_locale` varchar(10) not null default `'en'`, `contact_email` varchar(254) null, `contact_phone` varchar(20) null, `plan` varchar(32) null, `created_at`, `updated_at`.

**notification_setting** (one row per tenant): `id`, `tenant_id` unique, `enabled_types` text[] not null default `{joined,approaching,ready}`, `enabled_channels` text[] not null default `{web-push,console}`, `created_at`, `updated_at`. Unique `(tenant_id, id)` not needed (no children).

**branch**: `id`, `tenant_id`, `name` varchar(120), `address` varchar(255) null, `phone` varchar(20) null, `latitude` numeric(9,6) null and `longitude` numeric(9,6) null (reserved for consumer discovery, never read in the MVP), `is_active` bool default true, timestamps. `UNIQUE (tenant_id, id)`. Index `(tenant_id, is_active)`.

**app_user** (the entity is `User`, table `app_user` to avoid the reserved word `user`): `id`, `tenant_id`, `email` varchar(254) not null, `password_hash` varchar(72) not null, `name` varchar(120) not null, `role` varchar(16) check in (`owner`,`manager`,`staff`), `is_active` bool default true, `last_login_at` null, timestamps. **Unique index on `lower(email)`** (global, per assumption A2). `UNIQUE (tenant_id, id)`. Index `(tenant_id, role)`.

**refresh_token**: `id` (this is the JWT `jti`), `tenant_id`, `user_id`, `family_id` uuid, `token_hash` char(64) (sha256 hex of the full refresh JWT), `expires_at`, `revoked_at` null, `created_at`. FK `(tenant_id, user_id)` to `app_user`. Indexes: `(tenant_id, user_id)`, `(family_id)`, `(expires_at)`. Unique `(token_hash)`.

**error_log**: `id`, `tenant_id` uuid **null** (errors before authentication have no tenant; this is the single documented exception to NOT NULL), `level`, `message` text, `stack` text null, `status` int, `method`, `url` (query string and entry tokens stripped), `meta` jsonb (user id, param keys only; never request bodies, see 15), `created_at`. Index `(tenant_id, created_at desc)`.

**queue**: `id`, `tenant_id`, `branch_id`, `name` varchar(120), `slug` varchar(80) **globally unique**, `ticket_prefix` varchar(4) not null (uppercase letters), `strategy_key` varchar(32) not null default `'fcfs'`, `is_active` bool default true (soft archive), `accepting_joins` bool default true (pause), `default_locale` varchar(10) default `'en'`, `ask_service` bool default false, `ask_party_size` bool default false, `max_party_size` int default 20, `phone_mode` varchar(10) check (`hidden`,`optional`,`required`) default `'optional'`, `email_mode` check (`hidden`,`optional`) default `'optional'`, `default_service_minutes` int not null default 10 (1..480), `no_show_grace_seconds` int not null default 300 (30..3600), `approaching_threshold_positions` int null default 2 (1..50), `approaching_threshold_minutes` int null (1..240), `priority_enabled` bool default false, `ticket_counter_reset` varchar(8) check (`daily`,`never`) default `'daily'`, `max_waiting` int null (cap on simultaneous waiting entries), `discovery_visibility` varchar(10) default `'private'` (reserved for the consumer platform, ignored in the MVP), timestamps. `UNIQUE (tenant_id, id)`; FK `(tenant_id, branch_id)` to `branch`. Indexes: `(tenant_id, branch_id)`, unique `(slug)`. Both approaching thresholds null means the approaching notification is disabled for the queue. CHECKs: `approaching_threshold_positions IS NULL OR BETWEEN 1 AND 50`, `approaching_threshold_minutes IS NULL OR BETWEEN 1 AND 240`, `default_service_minutes BETWEEN 1 AND 480`, `no_show_grace_seconds BETWEEN 30 AND 3600`, `max_party_size BETWEEN 1 AND 100`, `max_waiting IS NULL OR max_waiting >= 1`, `ticket_prefix ~ '^[A-Z]{1,4}$'`, `slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`. `ticket_prefix` is unique within a branch among active queues: partial unique index **`UQ_queue_prefix_active_branch`** `(tenant_id, branch_id, ticket_prefix) WHERE is_active`.

**service**: `id`, `tenant_id`, `queue_id`, `name` varchar(120), `duration_minutes` int null (null falls back to `queue.default_service_minutes`), `is_active` bool default true (false means archived), `sort_order` int default 0, timestamps. `UNIQUE (tenant_id, id)`; FK `(tenant_id, queue_id)` to `queue`. Index `(tenant_id, queue_id, is_active, sort_order)`. Unique index **`UQ_service_name_active`** on `(tenant_id, queue_id, lower(name)) WHERE is_active`.

**resource** (counter, table or provider): `id`, `tenant_id`, `queue_id`, `name` varchar(120), `type` check (`counter`,`table`,`provider`), `capacity` int not null default 1 with `CHECK (capacity BETWEEN 1 AND 100)` (reserved for a later table-aware strategy, unused), `is_active` bool default true (staff toggle; "on break" equals inactive), `archived_at` timestamptz null (set when a resource that has references is "deleted", see 7.1; an archived resource also has `is_active = false` and can never be reactivated), timestamps. `UNIQUE (tenant_id, id)`; FK `(tenant_id, queue_id)`. Index `(tenant_id, queue_id, is_active)`. Unique index **`UQ_resource_name_active`** on `(tenant_id, queue_id, lower(name)) WHERE archived_at IS NULL` (an on-break resource still holds its name; an archived one releases it).

**queue_ticket_counter**: `tenant_id`, `queue_id`, `business_date` date, `last_value` int not null; primary key `(queue_id, business_date)`; FK `(tenant_id, queue_id)`. For `ticket_counter_reset = 'never'`, the **counter row** is keyed by the constant `1970-01-01`, while `queue_entry.business_date` always holds the real tenant-local date of the join (so analytics and the daily view stay correct). Because the unique index on entries is `(queue_id, business_date, display_number)`, a `never` queue can legitimately reuse a number on a different date only if the counter was reset, which only happens when the owner changes `ticket_counter_reset` mid-life: switching starts a new counter series (the counter row for the new key starts at 0), and the unique index is the arbiter. A collision (`23505` on that index, which can occur only right after such a switch on the same business date) makes the join transaction advance the counter once more and retry up to 3 times, then 409 `TICKET_CONFLICT`.

**queue_entry**:

| Column | Type / rule |
|---|---|
| `id` | uuid pk |
| `tenant_id`, `queue_id`, `branch_id` | not null. `branch_id` is denormalised for analytics. FKs `(tenant_id, queue_id)` and `(tenant_id, branch_id)`. |
| `service_id` | uuid null, FK `(tenant_id, service_id)` to `service` |
| `resource_id` | uuid null (assigned counter or provider), FK `(tenant_id, resource_id)` to `resource` |
| `customer_id` | uuid null, reserved for the future consumer identity table. No FK yet. |
| `token_hash` | char(64) null, sha256 hex of the entry token. Unique where not null. Set to null when anonymised. |
| `display_number` int, `display_code` varchar(12), `business_date` date | `display_code` like `A-012`. Unique `(queue_id, business_date, display_number)`. |
| `name` varchar(80) null, `phone` varchar(16) null, `email` varchar(254) null, `notes` varchar(500) null | **Check:** `anonymised_at IS NOT NULL OR name IS NOT NULL` |
| `party_size` int default 1 | |
| `locale` varchar(10) | customer-selected, defaults to queue locale |
| `source` | check (`self`,`staff`) |
| `priority` smallint default 0 | used only if `queue.priority_enabled` |
| `status` | check (`waiting`,`called`,`serving`,`served`,`cancelled`,`skipped`,`no_show`) |
| `queued_at` timestamptz | the FCFS ordering key. Equals `joined_at` at join. Updated on restore with placement `end`. |
| `joined_at`, `called_at`, `started_at`, `completed_at`, `cancelled_at`, `skipped_at`, `no_show_at` | timestamptz null, except `joined_at` not null. `called_at` is the latest call. |
| `call_count` int default 0 | incremented on call and on recall |
| `no_show_deadline_at` | timestamptz null, set while `called` |
| `cancelled_by` | varchar(8) null, check (`customer`,`staff`) |
| `position_at_join` int, `within_threshold_at_join` bool | used to avoid sending an "approaching" message to someone who was already near the front when they joined |
| `client_request_id` | uuid null, unique per queue where not null (join retry de-duplication) |
| `anonymised_at` | timestamptz null |
| `created_at`, `updated_at` | |

Indexes on `queue_entry`:
- `(tenant_id, queue_id, status, queued_at, id)`. This is the hot path for the waiting list and ordering.
- `(tenant_id, queue_id, joined_at)` for analytics.
- `(tenant_id, branch_id, joined_at)`.
- Unique `(token_hash) WHERE token_hash IS NOT NULL`.
- Unique `(queue_id, client_request_id) WHERE client_request_id IS NOT NULL`.
- Partial `(no_show_deadline_at) WHERE status = 'called'`.
- Partial `(tenant_id, phone) WHERE phone IS NOT NULL`. It serves the staff search exact-phone lookup and the staff-add `possibleDuplicate` advisory check (both are exact matches on the normalised E.164 value). It is not used by any public endpoint.

**push_subscription**: `id`, `tenant_id`, `entry_id`, `endpoint` text not null, `p256dh` varchar(128), `auth` varchar(64), `token_enc` text not null (the entry token, encrypted with AES-256-GCM, stored as `base64url(iv[12] || tag[16] || ciphertext)`; the web-push channel needs it to build the click URL `/t/<token>` at send time because the entry only keeps the token hash; the key is `ENTRY_TOKEN_ENC_KEY`, see 9.3; the token is never stored in plaintext anywhere), `user_agent` varchar(255) null, `created_at`. FK `(tenant_id, entry_id)` to `queue_entry` ON DELETE CASCADE. Unique `(entry_id, endpoint)`. Index `(tenant_id, entry_id)`. Maximum 3 subscriptions per entry.

**notification**: `id`, `tenant_id`, `entry_id` (FK cascade), `type` check (`joined`,`approaching`,`ready`), `channel` varchar(32), `sequence` int not null default 0 (`call_count` for `ready`, 0 otherwise, so a legitimate recall can notify again), `status` check (`pending`,`sent`,`failed`,`skipped`), `attempts` int default 0, `last_error` varchar(500) null, `sent_at` null, `created_at`, `updated_at`. **Unique `(entry_id, type, channel, sequence)`** is the idempotency key. Index `(tenant_id, entry_id)` and `(tenant_id, status, created_at)`.

**job**: `id`, `tenant_id` uuid **null** (the second documented exception to NOT NULL, for system jobs such as `maintenance.cleanup`; `CHECK (tenant_id IS NOT NULL OR type LIKE 'maintenance.%')` so every tenant-scoped job type must carry a tenant), `type` varchar(64), `payload` jsonb, `status` check (`pending`,`running`,`done`,`dead`), `run_at` timestamptz, `attempts` int default 0, `max_attempts` int default 5, `locked_at` null, `locked_by` varchar(64) null, `last_error` varchar(500) null, `dedupe_key` varchar(128) null, `completed_at` null, `created_at`, `updated_at`. FK `tenant_id` to `tenant` (nullable). Indexes: `(status, run_at)` and `(tenant_id, type)`. Unique partial `(dedupe_key) WHERE status = 'pending' AND dedupe_key IS NOT NULL` (used by all normal jobs). A second unique partial index `(dedupe_key) WHERE dedupe_key LIKE 'cleanup:%' AND status IN ('pending','running','done')` makes the daily cleanup run once per date regardless of status (see 9.5). Jobs older than 7 days in `done` are deleted by a daily cleanup (the only automatic deletion in the system, and it holds no personal data).

### 3.3 Migrations strategy

- Migrations are **hand-written SQL** in `apps/api/src/database/migrations/<timestamp>-<Name>.ts`, using `queryRunner.query(...)`. Composite FKs, partial indexes, `CHECK` constraints and `lower(email)` indexes are not expressible in entity metadata, so `migration:generate` is not used. Entities map columns with `@Column`/`@Index` only and are verified against the schema by an integration test (below).
- Three migrations. Each has a complete `down()`. Constraint and index names are explicit so the application can recognise `23505` errors by name: `UQ_tenant_slug`, `UQ_app_user_email_lower`, `UQ_queue_slug`, `UQ_queue_prefix_active_branch`, `UQ_service_name_active`, `UQ_resource_name_active`, `UQ_queue_entry_client_request`, `UQ_queue_entry_number`, `UQ_job_dedupe_pending`, `UQ_job_dedupe_cleanup`. The service maps `23505` to a 409 code by `error.constraint`: slug -> `SLUG_TAKEN`, prefix -> `PREFIX_TAKEN`, service/resource name -> `NAME_TAKEN`, email -> `EMAIL_TAKEN`.
  1. `InitialCore`: `tenant`, `notification_setting`, `branch`, `app_user`, `refresh_token`, `error_log`.
  2. `QueueEngine`: `queue`, `service`, `resource`, `queue_ticket_counter`, `queue_entry` and all their indexes.
  3. `NotificationsAndJobs`: `push_subscription`, `notification`, `job`.
- `synchronize` is never enabled in any environment (no config flag exists). `migrationsRun` is false. Migrations run explicitly through `src/database/migrate.ts`.
- `src/database/data-source.ts` exports a TypeORM `DataSource` built from the same config function as the app (`DATABASE_URL`, `DB_SSL`, `DB_POOL_MAX`, `DB_LOGGING`). Entities are loaded by glob `**/*.entity.{ts,js}` and migrations by `migrations/*.{ts,js}`, which works for both ts-node and compiled `dist`.
- `src/database/migrate.ts up|down` calls `dataSource.runMigrations({transaction: 'each'})` or `undoLastMigration()`, logs each name, and exits 0 or 1. The same file runs under ts-node in dev (`pnpm db:migrate`) and as compiled JS in Docker (`node dist/database/migrate.js up`).
- **Verification** (`test/migrations.int-spec.ts`): create an isolated schema, run all migrations (expect the 3 names recorded), run again (expect a no-op), revert three times (expect only the `migrations` table remains), run again. Then boot a `DataSource` with the entities and `synchronize: false` and run `SELECT` on every entity's table with all mapped columns, to catch entity/schema drift.
- If Docker is unavailable, the ladder in section 16.3 applies.

## 4. Tenancy enforcement

**Principal.** `AuthenticatedUser { userId, tenantId, role, email }` is the only source of the tenant for dashboard requests. A new `@TenantId()` param decorator reads `request.user.tenantId`. No DTO has a `tenantId` field, and `forbidNonWhitelisted` rejects one if sent.

**Guards (global, in this order via `APP_GUARD`):** `ThrottlerGuard`, then `JwtAuthGuard` (extended to skip routes marked `@Public()`, using `Reflector` and the existing `IS_PUBLIC_KEY`), then `RolesGuard` (rewritten for a single `role`: if `@Roles(...)` is present the user's role must be in the list, otherwise any authenticated role passes). Making `JwtAuthGuard` global fixes the starter's per-controller opt-in, where a forgotten `@UseGuards` leaves a route open.

**Tenant-scoped repository.** `common/tenancy/tenant-scoped.repository.ts`:

```
class TenantScopedRepository<E extends {id: string; tenantId: string}> {
  constructor(repo: Repository<E>)
  find(tenantId, opts?)                 // merges tenantId into every OR branch of `where`
  findById(tenantId, id): E | null
  getById(tenantId, id): E              // throws NotFoundException(code NOT_FOUND)
  create(tenantId, partial): E          // always overwrites tenantId
  save(tenantId, entity): E             // throws TenantMismatchError if entity.tenantId !== tenantId
  update(tenantId, id, patch)           // WHERE id AND tenant_id; strips tenantId/id from patch; 0 rows -> NotFound
  remove(tenantId, id)                  // same filter
  qb(alias, tenantId)                   // QueryBuilder with .where(alias.tenant_id = :tenantId) already applied
  withManager(manager: EntityManager)   // same API bound to a transaction
}
```

A provider helper `provideTenantRepo(Entity)` registers it under an injection token. Services inject `TenantScopedRepository<Queue>` and never `Repository<Queue>`.

**Enforcement of the rule "services use only the scoped repository":**
- An ESLint `no-restricted-imports` rule bans `InjectRepository` and `getRepository` outside `*.module.ts`, `database/**` and `common/tenancy/**`.
- An architecture unit test (`common/tenancy/architecture.spec.ts`) reads the `src` tree and fails if any of these patterns appears in a file outside the allow-list: `InjectRepository(`, `getRepository(`, and the regex `/\.(query|createQueryRunner)\(/` (this catches `dataSource.query(`, `manager.query(` and `queryRunner.query(`). The allow-list is exactly: files named `*.sql.ts`, `*.repository.ts`, `*.resolver.ts` (4.1); `jobs/postgres-job-queue.ts`; `jobs/maintenance.sql.ts`; `database/**` (migrations, seed, data source, migrate); `common/tenancy/**`; and `common/filters/http-exception.filter.ts` (writes `error_log` rows, 6.2). All raw SQL functions take `tenantId` as their first parameter (after an optional `manager`), and the test also fails if a `*.sql.ts` or `*.repository.ts` file contains a `FROM`, `UPDATE`, `DELETE FROM` or `INSERT INTO` on a business table without `tenant_id` in the same statement string (the only waivers are the resolvers, `maintenance.sql.ts`, `postgres-job-queue.ts` claim/reap statements, and `database/**`).
- **Where the required raw SQL lives.** `entries/queue-lock.repository.ts` is the home for the two statements the join/transition flow needs and no scoped-repository method can express: `lockQueue(manager, tenantId, queueId)` runs exactly `SELECT id FROM queue WHERE tenant_id = $1 AND id = $2 FOR NO KEY UPDATE` (throws `NotFoundException` on zero rows) and `nextTicketNumber(manager, tenantId, queueId, businessDate)` runs the upsert of 8.2 (`INSERT INTO queue_ticket_counter ... ON CONFLICT (queue_id, business_date) DO UPDATE SET last_value = queue_ticket_counter.last_value + 1 RETURNING last_value`). Analytics SQL lives in `analytics/analytics.sql.ts` (11). Job SQL lives in `jobs/postgres-job-queue.ts` (9.5), which exposes `cancelPendingByEntry` (12).

### 4.1 Unscoped resolvers

Some lookups must happen before the tenant is known. They are the only code allowed to query business tables without a `tenantId`, and they live in files named `*.resolver.ts` (on the architecture-test allow-list). A resolver method returns the single row (or null) and nothing else: no lists, no joins to other tenants' data, no writes.

| Class (file) | Methods | Used by |
|---|---|---|
| `AuthLookup` (`auth/auth-lookup.resolver.ts`) | `userByEmail(email): User \| null` (matches `lower(email)`), `refreshTokenById(jti): RefreshToken \| null` | login, refresh, logout |
| `PublicResolver` (`public/public.resolver.ts`) | `queueBySlug(slug): Queue \| null`, `entryByTokenHash(hash): QueueEntry \| null` | public controllers, customer socket handshake |
| `JobResolver` (`jobs/job.resolver.ts`) | `jobById(id): Job \| null` | job runner (the claimed job already carries `tenantId`; this exists only for admin/diagnostic reads and is not used by handlers) |

Rule: the caller takes `row.tenantId` from the resolver result and passes it to the scoped services for everything afterwards. A resolver result is never returned from a controller as-is. Resolver inputs are validated at the controller (slug regex, token length 43 chars base64url), and the token is hashed (`sha256`) before it reaches `entryByTokenHash`. System jobs (`tenantId` null) are processed by handlers that use only `maintenance.sql.ts`.

**Cross-tenant references on write.** Creating a queue with another tenant's `branchId`, an entry with another tenant's `serviceId`, and so on, first load the parent through the scoped repository (404 if foreign). The composite FK is the backstop.

**Public routes.** Tenant is derived from data the visitor holds: `queue.slug` or `sha256(entryToken)`. The resolved row's `tenant_id` is then passed to the same scoped services. Public endpoints never accept an id for a different object than the one the slug or token resolves to.

**404 not 403.** A cross-tenant id returns `404 NOT_FOUND`, the same as a nonexistent id, so existence is not revealed. 403 is used only for role failures.

**Test plan** (also AC-4.2): see 16.2.

## 5. Auth changes

### 5.1 Tokens

- Access JWT: `{ sub: userId, tenantId, role, email }`, secret `JWT_SECRET`, expiry `JWT_ACCESS_EXPIRY` (15m).
- Refresh JWT: `{ sub, tenantId, jti: refreshTokenRowId, fam: familyId }`, signed with a **separate** secret `JWT_REFRESH_SECRET`, expiry 7d. The starter signs both with one secret, so a refresh token is also a valid access token. This is fixed.
- The refresh token is delivered in an httpOnly cookie named `refreshToken` (the existing name), `sameSite: 'strict'`, `secure` in production, `path: '/api/auth'`. The web client always uses same-origin `/api` (see 13.1), so strict works in dev (through the proxy) and in production. `AuthController` has one helper, `cookieOptions()`, returning `{ httpOnly: true, sameSite: 'strict', secure: isProd, path: '/api/auth' }`. It is used by `res.cookie('refreshToken', token, { ...cookieOptions(), maxAge })` and by `res.clearCookie('refreshToken', cookieOptions())`. Browsers only clear a cookie when path, and for secure cookies the attributes, match, so the starter's option-less `clearCookie` is not used.

### 5.2 Registration and users

`POST /api/auth/register` (public, throttled 5 per minute per IP) takes `{ businessName, ownerName, email, password, timezone?, locale? }` and runs one transaction that creates `tenant` (slug from the name, `-2`, `-3` ... on collision), `notification_setting` defaults, a default `branch` named `Main`, and the `owner` user. It then issues tokens. A duplicate email (including a concurrent race, Postgres `23505` on the `lower(email)` index) returns `409 EMAIL_TAKEN`, and the transaction is rolled back so no orphan tenant remains. A `23505` on `tenant.slug` (two businesses with the same name registering at once) is detected by the constraint name (`UQ_tenant_slug`); the whole register transaction is retried with a freshly generated slug, up to 3 attempts, then `409 SLUG_TAKEN`. The email constraint (`UQ_app_user_email_lower`) is never retried.

**Register / staff input validation:**

| Field | Rule | On failure |
|---|---|---|
| `businessName` | required, trimmed, 2..120 chars | 400 `VALIDATION` |
| `ownerName` / staff `name` | required, trimmed, 1..120 chars | 400 `VALIDATION` |
| `email` | required, `isEmail`, max 254, stored as typed but unique case-insensitively | 400 `VALIDATION`; 409 `EMAIL_TAKEN` |
| `password` (register, staff create, reset) | string, min 10 chars, max 72 **bytes** (bcrypt limit, measured with `Buffer.byteLength`), at least one letter and one digit | 400 `PASSWORD_WEAK` |
| `timezone` | optional, default `Asia/Kolkata`; must be in `Intl.supportedValuesOf('timeZone')` (cached `Set`, plus `UTC`) | 400 `TIMEZONE_INVALID` |
| `locale` / `defaultLocale` | optional, default `en`; must be in `SUPPORTED_LOCALES` | 400 `LOCALE_UNSUPPORTED` |
| tenant `slug` (generated) | `slugify(businessName)`: lowercase, ASCII letters/digits/hyphens, 3..80 (padded with `-biz` if shorter, e.g. non-Latin names), not in the reserved list; on collision try `-2`, `-3`, ... `-20`, then 409 `SLUG_TAKEN` | |

Staff management (`/api/staff`, see 7.1). Rules, enforced in `StaffService`:
- `owner` may create or change any role. `manager` may create and edit only `staff`-role users.
- Nobody changes their own role or deactivates themselves.
- Removing, demoting or deactivating the last active owner is rejected with `409 LAST_OWNER`. The check runs inside a transaction that first does `SELECT ... FOR UPDATE` over the tenant's owner rows. The owner of this invariant is the service layer, since the rule is not expressible as a simple constraint.
- Staff are created with an initial password set by the creator (no email delivery in scope). There is no forced-change flow in the MVP (backlog).
- Deactivating a user sets `is_active = false` and revokes all their refresh tokens.

### 5.3 Validation, rotation and reuse detection

- `JwtStrategy.validate(payload)` loads the user by `(tenantId, sub)` from Postgres via the scoped repository and rejects (401) if missing, inactive, or if `user.tenantId !== payload.tenantId`. The returned principal takes `role` from the DB, so role changes and deactivation apply on the next request even if the token is still valid. It costs one indexed query per request, which is acceptable for the dashboard.
- Refresh: verify the signature with `JWT_REFRESH_SECRET`, load the row by `jti` through `AuthLookup.refreshTokenById` (4.1), compare `sha256(token)` to `token_hash` with `crypto.timingSafeEqual`, and check `revoked_at` and `expires_at`. The row is then locked (`SELECT ... FOR UPDATE`) so two concurrent refreshes serialise. On success, mark the row revoked (`revoked_at = now`) and insert a new row in the same family. This replaces the starter, which stored raw tokens.
- **Reuse grace window.** If the presented token matches a **revoked** row, the outcome depends on `now - revoked_at`: within `REFRESH_REUSE_GRACE_SECONDS` (default 10) it is treated as a benign race (two tabs, or the interceptor and a reload refreshing together): return `401 INVALID_REFRESH` **without** revoking the family and without clearing the cookie, and the client retries: the first retry fires **300 ms** after the 401 and a second one **1 s** after that, each re-reading the cookie (the browser needs a moment to store the winner's `Set-Cookie`), and only if both retries also return `INVALID_REFRESH` does the client treat it as a logout. Older than the window it is treated as theft: revoke the whole family, clear the cookie, return 401 `INVALID_REFRESH` and log at warn. The web client also de-duplicates refreshes: `AuthService.refresh()` shares one in-flight promise, and a `BroadcastChannel('inline-auth')` tells other tabs to wait 500 ms and re-read instead of refreshing at the same moment.
- **Logout** is `@Public()` and driven by the cookie, so it works with an expired access token: it reads `refreshToken`, if it verifies and the row exists it sets `revoked_at` on that row (idempotent), and it always calls `res.clearCookie('refreshToken', cookieOptions())` and returns 200 even when the cookie is missing or invalid. A daily cleanup job removes rows expired for more than 7 days.
- `RefreshTokenGuard` and `RefreshTokenStrategy` are replaced by a plain service method fed from the cookie, so the files named in section 2 are deleted.

### 5.4 OAuth decision

> Update: Google sign-in was added back at the user's request (GitHub stays removed). Rules: verified Google email only; an existing user with that email is linked (refresh tokens revoked if the email was not verified before); otherwise a new tenant is created with the user as owner via `AuthService.createTenantWithOwner` (the email-registration path); disabled users are rejected; no invitation model exists, so there is no invite step. Columns come from migration `1700000000004-UserOAuthColumns`. See `.agents/tasks/google-auth/plan.md`.

Google and GitHub strategies, their controller routes, the `provider`/`providerId` columns, the web `oauth-callback` component and the related env vars and config are **deleted**. They have no tenant-onboarding semantics (which tenant does a Google login belong to?), and keeping dead credentials in config is a risk. If OAuth sign-in is wanted later, it is added as an invite-bound login for existing users, noted in architecture.md.

## 6. API module layout (`apps/api/src`)

```
main.ts                      trust proxy (prod), helmet, cookie-parser, CORS, prefix 'api', ValidationPipe, swagger
app.module.ts
config/        configuration.ts (namespaces: app, database, jwt, security, push, jobs, i18n, notifications)
               env.validation.ts (fails fast, see 6.1)
database/      typeorm.config.ts, data-source.ts, migrate.ts, seed.ts, migrations/, naming via SnakeNamingStrategy
common/        decorators/ (public, roles, current-user, tenant-id)
               tenancy/ (tenant-scoped.repository.ts, provide-tenant-repo.ts, architecture.spec.ts)
               filters/ http-exception.filter.ts (ported)  interceptors/ (logging, transform)
               clock/clock.ts   tx/run-in-transaction.ts   util/ (slug.ts, token.ts, phone.ts, business-date.ts)
               error-codes.ts   entities/error-log.entity.ts   logs/logs.controller.ts
auth/          auth.module/controller/service, auth-lookup.resolver.ts, dto/, strategies/jwt.strategy.ts, guards/ (jwt-auth, roles)
tenant/        tenant.entity, notification-setting.entity, tenant.service/controller
user/          user.entity, refresh-token.entity, staff.service/controller
branch/        branch.entity, service/controller
queue/         queue.entity, service.entity (named catalog-service to avoid clashing with Nest "service"), resource.entity,
               queue-config.service/controller, catalog-service.service/controller, resource.service/controller, qr.service
engine/        PURE, no Nest/TypeORM imports. types.ts, state-machine.ts, strategy/queue-strategy.ts, strategy/fcfs.strategy.ts,
               strategy/strategy-registry.ts, positions.ts, eta.ts, approaching.ts, index.ts
entries/       queue-entry.entity, queue-lock.repository.ts (lockQueue, nextTicketNumber: the only raw SQL of the flow, see 4), queue-notification-trigger, queue-operations.service (all mutations),
               queue-read.service (snapshots, positions/ETA via engine), entries.controller, entry-token.service
public/        public.resolver.ts, public-queue.controller, public-entry.controller, entry-token.throttler.ts, dto/ (customer-facing API)
realtime/      queue-events.bus.ts, realtime.gateway.ts, realtime.broadcaster.ts
notifications/ push-subscription.entity, notification.entity, notification-channel.ts (interface + token),
               channels/web-push.channel.ts, channels/console.channel.ts, notification.service.ts,
               notification-delivery.handler.ts, notification-settings (in tenant/)
jobs/          job.entity, job-queue.ts (interface + token), postgres-job-queue.ts, job.resolver.ts, maintenance.sql.ts, job-runner.service.ts, job-handlers (registry), handlers/*
analytics/     analytics.sql.ts, analytics.service/controller
i18n/          i18n.service.ts, locales/en.json
health/        health.controller.ts (GET /api and GET /api/health)
```

The starter's `app.controller/service` become `health/`. `user/` is the staff module (CRUD of `app_user`), kept under its existing name to limit churn.

Module dependency rules (no cycles): `entries` depends on `engine`, `jobs`, `notifications`, and `realtime`'s bus only. `realtime` depends on `entries`' `QueueReadService`, so the dependency goes `entries -> bus <- realtime`. `notifications` depends on `jobs` and `i18n`. `public` and the dashboard controllers depend on `entries`, `queue` and `notifications`.

### 6.1 Configuration and env validation

`env.validation.ts` runs at boot via `ConfigModule.forRoot({ validate })`. Required: `DATABASE_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `PUBLIC_WEB_URL`, `ENTRY_TOKEN_ENC_KEY` (base64 of exactly 32 bytes, checked by decoding; `.env.example` ships a dev value and the README tells how to generate one: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`). In production `JWT_SECRET`, `JWT_REFRESH_SECRET` and `ENTRY_TOKEN_ENC_KEY` must not equal the example defaults, and the two JWT secrets must be at least 32 characters and differ from each other, else boot fails (fatal, exit 1, logged at error). The VAPID keys are optional: if `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` are missing, the web-push channel registers as disabled and logs a warning at boot, and the app still works with the console channel. All defaults for numeric env vars are listed in 14.3.

### 6.2 Cross-cutting adaptations

- `HttpExceptionFilter`: injects the `ErrorLog` TypeORM repository (it is the one allowed raw-repository user, listed in the allow-list). Persistence is best-effort and never throws. Only 5xx responses and unexpected exceptions are persisted by default (4xx validation noise would flood the table). The log row never stores request bodies, and URLs are scrubbed by `scrubUrl()`, which replaces `/t/<x>` and `/public/entries/<x>` segments with `:token`.
- Error response body is unchanged in shape (`success`, `message`, `data`, `timestamp`, `path`), with `data.code` added for machine-readable codes (`common/error-codes.ts`). The web maps `code` to translation keys.
- `TransformInterceptor` passes through `StreamableFile` and Buffers untouched (needed for the QR download).
- **Entry tokens are kept out of every log.** (a) `LoggingInterceptor` uses `scrubUrl()`. (b) `nestjs-pino` (`pino-http`) logs `req.url` on its own, so `LoggerModule.forRoot` sets `pinoHttp.serializers.req = (req) => ({ id: req.id, method: req.method, url: scrubUrl(req.url) })` (and `res` keeps only `statusCode`); a unit test (`logger.config.spec.ts`) feeds `/api/public/entries/<43-char token>/status?x=1` and `/t/<token>` through the serializer and asserts the token is absent. (c) pino `redact` also covers `req.headers.authorization` and `req.headers.cookie`. (d) nginx and helmet send `Referrer-Policy: no-referrer` so the token is never sent as a referrer (nginx part in 14.2). (e) The nginx access log masks the token (14.2).
- `ThrottlerModule`: global default `RATE_LIMIT_MAX=300` per `RATE_LIMIT_TTL=60` seconds per IP (the starter default of 10 per minute would break the dashboard). Customers at one venue share a NAT address, so public limits are designed around that. A custom `AppThrottlerGuard extends ThrottlerGuard` overrides `getTracker(req)`: for routes under `/public/entries/:token` it returns `entry:<sha256(token) first 16 hex>`; for everything else it returns the client IP. Limits (per tracker per 60 s): `POST /auth/register` 5 per IP; `POST /auth/login` 10 per IP; `POST /public/queues/:slug/entries` (join) **60 per IP**, which is more than one customer per second at a single venue; `GET /public/queues/:slug` 120 per IP; all `/public/entries/:token*` routes 60 per **token** (the status fallback poll is 6 requests per minute, so a single entry never approaches this); `POST /public/entries/:token/cancel` and `DELETE` 10 per token. The IP limit for `GET /public/vapid-key` is 60. Throttle state is in memory (single instance, D-A6). WebSocket connections are limited to 10 new connects per minute per token or per user id inside the gateway middleware.
- `main.ts` additions: `app.set('trust proxy', 1)` when `NODE_ENV=production` so throttling sees the client IP behind nginx; the console banner uses ASCII (the starter's emoji is garbled in cmd); Swagger title becomes "InLine API".

## 7. REST API

All paths are under `/api`. The response wrapper `{ success, message, data }` is kept. Dashboard routes need a Bearer access token. Roles: **O**wner, **M**anager, **S**taff. "all" means O, M and S.

### 7.1 Dashboard

| Method + path | Roles | Notes |
|---|---|---|
| `POST /auth/register` | public | creates tenant + owner + default branch (5.2) |
| `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout` | public (all three; refresh and logout are driven by the `refreshToken` cookie) | as in 5.3 |
| `GET /auth/me` | all | `{ id, email, name, role, tenant: {id, name, timezone, defaultLocale} }` |
| `GET /tenant`, `PATCH /tenant` | all / O,M | name, timezone, defaultLocale, contact fields. Slug is read-only. |
| `GET/PUT /tenant/notification-settings` | O,M | `{ enabledTypes[], enabledChannels[] }`, validated against known types and registered channels |
| `GET/POST /branches`, `GET/PATCH /branches/:id` | all read / O,M write | |
| `DELETE /branches/:id` | O,M | 409 `HAS_QUEUES` if any queue references it, else hard delete |
| `GET /queues?branchId=`, `POST /queues` | all / O,M | create accepts all `queue` config fields. `slug` optional (generated from the name). |
| `GET /queues/:id`, `PATCH /queues/:id` | all / O,M | slug edit allowed, must stay globally unique (409 `SLUG_TAKEN`). Changing `strategy_key` must be a registered key. |
| `DELETE /queues/:id` | O,M | hard delete only if it has zero entries, else 409 `HAS_ENTRIES` (use `isActive=false`). One transaction: lock the queue (`lockQueue`), count entries (any status, including anonymised ones; non-zero -> 409 `HAS_ENTRIES`), then delete in this order for `(tenant_id, queue_id)`: pending `job` rows whose payload `queueId` equals the queue (via `JobQueue.cancelPendingByQueue`), `queue_ticket_counter`, `resource`, `service`, and finally the `queue` row. The child deletes are legal because the zero-entry check guarantees no `queue_entry` references them. Any remaining `23503` is mapped to 409 `HAS_REFERENCES` (never a 500). Covered by `queue-flow.int-spec.ts` (a seeded queue with services and resources and zero entries deletes cleanly; a queue with one entry returns `HAS_ENTRIES`). |
| `GET /queues/:id/qr?format=png\|svg&size=512&download=1` | all | QR encoding `${PUBLIC_WEB_URL}/q/${slug}`. `size` 128..1024. |
| `GET /queues/:id/link` | all | `{ url }` |
| `GET/POST /queues/:queueId/services`, `PATCH/DELETE /services/:id` | all read / O,M write | delete: if any entry references the service it is archived (`isActive=false`, response `{archived:true}`), else hard delete |
| `GET/POST /queues/:queueId/resources`, `PATCH/DELETE /resources/:id` | all read / O,M write | same delete rule against `resource_id` references; "archived" for a resource means `archived_at = now` and `is_active = false` (response `{archived:true}`); an archived resource is excluded from every list, from capacity (8.1) and from name uniqueness, and cannot be reactivated (`PATCH`/availability on it returns 404) |
| `PATCH /resources/:id/availability` | all | body `{ isActive }`. Staff may toggle a counter on or off. |
| `GET /queues/:id/live` | all | dashboard snapshot (7.3) |
| `GET /queues/:id/entries?status=&search=&from=&to=&limit=50&offset=0` | all | history and search. `limit` max 200. `search`: if the trimmed value normalises to a valid E.164 phone (per the 8.2 rule, at least 7 digits) it is an **exact** match on `phone` (uses the partial phone index); otherwise it matches `name` or `display_code` with a parameterised case-insensitive `ILIKE '%term%'` (wildcards `%`, `_`, `\` escaped), always within `tenant_id` and `queue_id` and the date range, so it scans only one queue's rows. Anonymised rows show `name: null`. |
| `POST /queues/:id/entries` | all | manual add. Same body as public join plus `priority?`. Returns the entry, the one-time `entryToken`/`entryUrl` and `possibleDuplicate: boolean` (advisory: true when another `waiting`/`called`/`serving` entry in this queue has the same normalised phone; it never blocks the add). |
| `POST /queues/:id/call-next` | all | body `{ resourceId? }` |
| `POST /entries/:id/recall`, `/skip`, `/start`, `/serve`, `/cancel` | all | `start` may take `{ resourceId? }` |
| `POST /entries/:id/restore` | all | body `{ placement: 'end' \| 'original' }`, default `end` |
| `PATCH /entries/:id` | all | `priority`, `notes`, `partySize`, `serviceId` (only while `waiting`) |
| `DELETE /entries/:id` | all | anonymise (12). 409 `ENTRY_IN_SERVICE` while status is `serving`. |
| `GET /entries/:id/notifications` | all | delivery status rows (type, channel, status, attempts, lastError, sentAt) |
| `GET/POST /staff`, `PATCH /staff/:id`, `POST /staff/:id/reset-password`, `DELETE /staff/:id` | O,M | `DELETE` deactivates. Rules in 5.2. |
| `GET /analytics/summary`, `/analytics/hourly`, `/analytics/daily` | O,M | section 11 |
| `GET /logs?limit=` | O | tenant's error logs |
| `GET /` and `GET /health` | public | `/health` runs `SELECT 1` and returns 503 if the DB is down |

### 7.1.1 Validation of configuration inputs

All DTOs use `class-validator` with `whitelist` and `forbidNonWhitelisted`. Failures are 400 `VALIDATION` (field messages in `data`) unless a code is shown.

| Input | Rule |
|---|---|
| queue `slug` | optional on create. Regex `^[a-z0-9]+(-[a-z0-9]+)*$`, length 3..80, not in the reserved list in `common/util/slug.ts`: `api`, `socket.io`, `q`, `t`, `dashboard`, `login`, `register`, `assets`, `health`, `admin`, `public`, `ngsw`, `manifest`, `static`. If omitted it is generated from `name` (same slugify as tenant slugs) and on collision tries `-2` ... `-20`, then 409 `SLUG_TAKEN`. If supplied and taken: 409 `SLUG_TAKEN` immediately (no suffixing). Reserved: 400 `SLUG_RESERVED`. A `23505` race on the unique index maps to 409 `SLUG_TAKEN`. |
| queue `name` | required, trimmed, 1..120 |
| `ticketPrefix` | optional. Default: take `name.normalize('NFKD')`, remove every character outside `A-Za-z`, and use the first remaining letter uppercased, or `Q` if none remains (so a Devanagari or accented-only name gives `Q`, never an invalid prefix). If supplied: `^[A-Z]{1,4}$` (lowercase input is uppercased first); unique among **active** queues of the same branch (409 `PREFIX_TAKEN`) so codes in one branch stay unambiguous |
| `strategyKey` | one of the registered keys (currently `fcfs`), else 400 `STRATEGY_UNKNOWN` |
| `defaultServiceMinutes` | integer 1..480 |
| `noShowGraceSeconds` | integer 30..3600 |
| `approachingThresholdPositions` / `approachingThresholdMinutes` | integer 1..50 / 1..240, or null (both null disables approaching notifications) |
| `maxPartySize` | integer 1..100. `maxWaiting`: integer >= 1 or null |
| `phoneMode`, `emailMode`, `ticketCounterReset` | enum values from section 3.2 |
| service / resource `name` | required, trimmed, 1..120, unique per queue case-insensitively among active rows (409 `NAME_TAKEN`) |
| service `durationMinutes` | integer 1..480 or null |
| resource `type` | `counter` \| `table` \| `provider`. `capacity`: integer 1..100 |
| abuse guards (not product limits) | env-configurable generous ceilings that exist only to stop runaway scripts: `LIMIT_BRANCHES` (default 100 per tenant), `LIMIT_QUEUES` (500 per tenant), `LIMIT_SERVICES_PER_QUEUE` (200), `LIMIT_RESOURCES_PER_QUEUE` (500); exceeding one returns 409 `LIMIT_REACHED`. Counts exclude archived rows. They are not requirements and a bank with hundreds of counters is served by raising the env value. |
| branch `name` | required, 1..120. `address` <= 255. `phone`: optional, normalised like customer phones (400 `PHONE_INVALID`). |
| branch `openingHours` | **dropped from the MVP**: the column `opening_hours` is removed from the `branch` table (section 3.2). Opening-hours enforcement is backlog. |
| tenant `timezone`, `defaultLocale`, `contactEmail`, `contactPhone` | as in the 5.2 validation table; `contactEmail` is `isEmail` max 254 |
| `notification-settings` | `enabledTypes` subset of `joined`, `approaching`, `ready`; `enabledChannels` subset of the registered channel keys (400 `CHANNEL_UNKNOWN`) |

### 7.2 Public (no auth, `@Public()`, throttled)

| Method + path | Purpose |
|---|---|
| `GET /public/vapid-key` | `{ publicKey }` or 404 `PUSH_DISABLED` when keys are not configured |
| `GET /public/locales` | `{ supportedLocales: string[], defaultLocale }`, read from the API env `SUPPORTED_LOCALES` (the single source of truth for enabled locales, the web has no locale list of its own) |
| `GET /public/queues/:slug` | queue summary: `name`, `businessName`, `branchName`, `state`, `askService`, `askPartySize`, `maxPartySize`, `phoneMode`, `emailMode`, `services[{id,name}]` (active only), `waitingCount`, `estimatedWaitMinutes`, `nowServing`, `defaultLocale`, `supportedLocales`. **`state` rules:** `'closed'` when `queue.is_active = false` (the endpoint still returns 200 with `state:'closed'`, the name fields, `services: []`, `waitingCount: 0`, `estimatedWaitMinutes: null`, `nowServing: null`; a join returns 409 `QUEUE_CLOSED`); `'paused'` when active and `accepting_joins = false`; otherwise `'open'`. 404 `NOT_FOUND` only for an unknown slug. **`estimatedWaitMinutes`** (what a new joiner would wait) = the ETA of one synthetic waiting entry (`queuedAt = now`, `serviceId = null`, so the queue default duration, `priority = 0`) appended to the real waiting list and run through `estimateWaits` (8.1); null when capacity is 0. **`nowServing`** = `display_code` of the `called` or `serving` entry with the greatest `called_at` in this queue, or null. |
| `POST /public/queues/:slug/entries` | join (8.2). Returns 201 `{ entryToken, entryUrl, displayCode, status, position, etaMinutes }`. On a repeated `clientRequestId` that already created an entry it returns **409 `ALREADY_JOINED`** with no data besides the code (the token cannot be re-issued: see below). |
| `GET /public/entries/:token` | own view: `displayCode`, `status`, `name`, `queueName`, `businessName`, `serviceName`, `resourceName`, `position`, `waitingAhead`, `etaMinutes`, `estimatedStartAt`, `nowServing` (same definition as in the queue summary), `calledAt`, `graceDeadlineAt`, `locale`, `hasPushSubscription`, `canCancel`. No other customer's data. |
| `POST /public/entries/:token/cancel` | allowed in `waiting`, `called`. 409 `ILLEGAL_TRANSITION` otherwise. |
| `DELETE /public/entries/:token` | anonymise own data (12) |
| `PATCH /public/entries/:token` | `{ locale }` only |
| `PUT /public/entries/:token/push-subscription`, `DELETE ...` | register or remove a subscription (9.3) |
| `GET /public/entries/:token/manifest.webmanifest` | per-entry manifest (13.4). Sends `Access-Control-Allow-Origin: *`. |

Idempotent retry detail (single behaviour, 409): the token is not stored in plain text, so a retried join with a known `clientRequestId` cannot re-issue it. The client generates `clientRequestId` (a uuid) once per form, and on a network error it retries with the same id. The server checks `clientRequestId` **first**, before capacity and queue-state checks: if an entry with that id exists in the queue, it returns 409 `ALREADY_JOINED` with no token (a concurrent duplicate is caught by the unique index `(queue_id, client_request_id)` and mapped to the same response). The web UI shows "You may already be in the queue, check your link" (the first response is lost only in rare network failures). This is an accepted limitation, and the alternative of storing recoverable tokens was rejected for security reasons.

### 7.3 Snapshot shapes

`GET /queues/:id/live` and the `queue:snapshot` event return:

```
{ queue: { id, name, acceptingJoins, isActive, displayPrefix },
  waiting: [{ id, displayCode, name, phone, partySize, serviceName, priority, position, etaMinutes, joinedAt, hasPush }],
  called:  [{ id, displayCode, name, resourceName, calledAt, noShowDeadlineAt, callCount }],
  serving: [{ id, displayCode, name, resourceName, startedAt }],
  resources: [{ id, name, type, isActive, busyWith }],     // archived resources are excluded; busyWith = display_code of the called/serving entry whose resource_id is this resource, else null
  stats: { waitingCount, servedToday, avgWaitTodayMin, avgServiceTodayMin, activeResources } }
```

"Today" uses the tenant timezone. `served` and `stats` read from indexed queries (cheap at queue-day scale).

## 8. Queue engine

### 8.1 Pure domain module (`engine/`)

Types (no framework imports):

```
EngineEntry   { id, status, priority, queuedAt, joinedAt, serviceId|null, calledAt|null, startedAt|null, callCount }
EngineConfig  { priorityEnabled, defaultServiceMinutes, noShowGraceSeconds }
EngineService { id, durationMinutes|null }
ObservedStat  { avgMinutes, sampleCount }                 // keyed by serviceId or '*'
EngineContext { now: Date, config, services: Map, servingCapacity: number, observed: Map }
```

**State machine** (`state-machine.ts`): `applyAction(entry, action, now, opts?) -> { status, patch }` where `patch` has the timestamp and counter fields to set. It throws `IllegalTransitionError(from, action)` for anything not in the table.

| From | Action | To | Patch |
|---|---|---|---|
| waiting | call | called | `calledAt=now`, `callCount+1`, `noShowDeadlineAt=now+grace` |
| waiting | cancel | cancelled | `cancelledAt=now` |
| called | recall | called | `calledAt=now`, `callCount+1`, new deadline |
| called | start | serving | `startedAt=now`, clear deadline |
| called | complete | served | `startedAt=startedAt??now`, `completedAt=now`, clear deadline |
| called | skip | skipped | `skippedAt=now`, clear deadline |
| called | noShow | no_show | `noShowAt=now`, clear deadline. Only valid when `now >= deadline`. |
| called | cancel | cancelled | `cancelledAt=now`, clear deadline |
| serving | complete | served | `completedAt=now` |
| skipped / no_show | restore | waiting | `queuedAt = now` (placement `end`) or keep (placement `original`); `startedAt` cleared; `resourceId` cleared; `noShowDeadlineAt` cleared; `calledAt` is **kept** (it is the time of the latest call and analytics rely on "was ever called", see 11); `callCount` kept |
| skipped | cancel | cancelled | `cancelledAt=now` |
| served / cancelled | anything | illegal | |

A restored entry's earlier `skippedAt` / `noShowAt` stay set, because the no-show rate in analytics counts entries that ever had `no_show_at` (section 11).

**Strategy interface** (`strategy/queue-strategy.ts`):

```
interface QueueStrategy {
  readonly key: string;
  order(waiting: EngineEntry[], ctx: EngineContext): EngineEntry[];   // full ordering of waiting entries
  pickNext(waiting: EngineEntry[], ctx: EngineContext): EngineEntry | null;  // default: order(...)[0] ?? null
}
```

`FcfsStrategy.order` sorts by `queuedAt` ascending, then `id` ascending for a deterministic tie-break. **Priority extension point:** if `ctx.config.priorityEnabled` is true, the sort key is `priority` descending first, then `queuedAt`, then `id`. When disabled, `priority` is ignored entirely, even if non-zero in the data. `StrategyRegistry` maps `strategy_key` to an instance; only `fcfs` is registered, and an unknown key at runtime throws `UnknownStrategyError`, surfaced as a 500 plus an error log (it cannot happen through the API because PATCH validates the key). A future table-aware or appointment strategy is a new class registered under a new key, and nothing else changes.

**Positions** (`positions.ts`): `computePositions(strategy, entries, ctx) -> Map<id, number>` (1-based, over `status = 'waiting'` only). Positions are **derived, never stored**, so cancel, skip, add and restore are consistent by construction and cannot drift. Only `position_at_join` is persisted.

**ETA** (`eta.ts`): `estimateWaits(strategy, entries, ctx) -> Map<id, {position, etaMinutes|null, estimatedStartAt|null}>`.

Algorithm (list scheduling over servers):
1. `servingCapacity` is supplied by the caller and counts only **non-archived** resources (`archived_at IS NULL`): the number of those with `is_active = true`; if the queue has **no non-archived resource rows at all** (none ever created, or all archived), it is 1 (an implicit single server); if non-archived rows exist but all are inactive (on break), it is 0.
2. If capacity is 0, every entry gets `etaMinutes = null` (unknown) and the UI shows "No one is serving right now".
3. Build `free[0..capacity-1]` (minutes from now until each server frees up). Entries in `serving` contribute `max(0, dur(e) - (now - startedAt))`. Entries in `called` contribute `dur(e)` (assumed to start now). Take these remaining times in ascending order and assign them to the first servers. If more entries are occupying than there are servers, the extras are ignored. The remaining servers start at 0.
4. For each waiting entry in strategy order: pick the server with the smallest `free[i]` and call it `t`. The entry's ETA is `ceil(t)` and `estimatedStartAt = now + t`. Then `free[i] = t + dur(entry)`.
5. `dur(e)` = base duration blended with observed data. Base is `service.durationMinutes ?? config.defaultServiceMinutes`. If `observed` has a stat for the entry's service (or `'*'`) with `sampleCount >= 5`, then `w = min(sampleCount, 20) / 40` (maximum 0.5) and `dur = base * (1 - w) + observed.avgMinutes * w`. The observed stat is the average of `completed_at - started_at` over the last 50 served entries in the last 14 days (per queue and service), computed by `QueueReadService`, not by the engine.
6. Party size is ignored (out of scope per decision 6).

For identical durations `d`, `N` entries ahead and `S` free servers this reduces to `floor(N/S) * d` minutes, which matches the simple formula in A5. The simulation also handles mixed service durations and busy servers correctly. Position 1 with a free server has an ETA of 0, shown as "You're next".

**Approaching** (`approaching.ts`): `isApproaching(position, etaMinutes, thresholds) -> boolean` is true if `thresholds.positions != null && position <= positions`, or `thresholds.minutes != null && etaMinutes != null && etaMinutes <= minutes`. Both null means false.

**Unit tests** (`engine/*.spec.ts`, section 16.1) cover all of the above.

### 8.2 Entry operations (`entries/queue-operations.service.ts`)

Every mutation follows one template:

1. `runInTransaction` (retries up to 3 times on Postgres `40P01` deadlock or `40001` serialisation failure).
2. `lockQueue(manager, tenantId, queueId)` (`entries/queue-lock.repository.ts`, which runs `SELECT id FROM queue WHERE tenant_id=$1 AND id=$2 FOR NO KEY UPDATE`). This serialises all mutations of one queue. **Entry endpoints** (`/entries/:id/*`, `/public/entries/:token/*`) know only the entry, so they follow a fixed lock order: (a) read the entry's `queue_id` **without** a lock (scoped read), (b) `lockQueue` for that queue, (c) re-read the entry (now under the lock) and re-check its status and `call_count` before applying the action. Entry rows are never locked before the queue, so no two paths can lock in opposite orders. Contention is acceptable at queue scale. It is also what guarantees that two simultaneous `call-next` requests pick different entries (the second waits for the first, then sees the first entry as `called`). The queue lock is the owner of the "no double call" invariant.
3. Load the entries needed, call the engine (`pickNext` / `applyAction`), write the row.
4. Insert jobs and notification rows in the same transaction (outbox pattern).
5. After commit, publish `QueueChanged { tenantId, queueId, entryIds }` on `QueueEventsBus`.

**Join** (public and manual): validate (below), lock the queue, check `accepting_joins` and `max_waiting`, allocate the ticket (`INSERT ... ON CONFLICT (queue_id, business_date) DO UPDATE SET last_value = queue_ticket_counter.last_value + 1 RETURNING last_value`), generate the token (`crypto.randomBytes(32).toString('base64url')`, 256 bits; the stored value is `sha256` hex), compute `position_at_join` and `within_threshold_at_join` with the engine, insert the entry, enqueue the `joined` notification and a `queue.evaluate` job (deduped).

`display_code` = `${prefix}-${String(n).padStart(3,'0')}` (the number grows beyond 3 digits naturally). `business_date` is the current date in the tenant timezone (`common/util/business-date.ts`).

**Join validation (external input):**

| Field | Rule | On failure |
|---|---|---|
| `name` | required, string, trimmed, 1..80 chars, no control characters | 400 `VALIDATION` |
| `phone` | per `queue.phone_mode`: `required` -> must be present (400 `PHONE_REQUIRED`); `optional` -> may be absent; `hidden` -> ignored and not stored. When present, normalised: remove spaces, dashes, dots and parentheses; then in this order: a leading `00` is replaced by `+` (international prefix); else a leading `+` is kept; else a single leading `0` (trunk prefix, e.g. `09876543210`) is stripped and the remaining national number gets `DEFAULT_PHONE_COUNTRY_CODE` (default `+91`); else a bare number gets `DEFAULT_PHONE_COUNTRY_CODE`; the result must match `^\+[1-9]\d{6,14}$` | 400 `PHONE_INVALID` |
| `email` | optional (ignored if `email_mode='hidden'`), RFC-style `isEmail`, max 254 | 400 `VALIDATION` |
| `serviceId` | required if `ask_service` (400 `SERVICE_REQUIRED`); must be an active service of this queue (404 `NOT_FOUND`); ignored if `ask_service` is false | |
| `partySize` | integer 1..`max_party_size`, only if `ask_party_size`, else forced to 1 | 400 `VALIDATION` |
| `locale` | optional, must be in `SUPPORTED_LOCALES`, else the queue default is used | 400 `LOCALE_UNSUPPORTED` |
| `clientRequestId` | optional uuid | 400 `VALIDATION` |
| `priority` (manual add only) | integer 0..9, honoured only if `priority_enabled` | |
| queue state | `is_active` and `accepting_joins` | 409 `QUEUE_CLOSED` |
| queue capacity | `waiting` count `< max_waiting` when set | 409 `QUEUE_FULL` |
| order of checks | 1. field validation, 2. `clientRequestId` already used in this queue (checked first, before any state check) -> 409 `ALREADY_JOINED`, 3. queue state -> `QUEUE_CLOSED`, 4. capacity -> `QUEUE_FULL` | |
| duplicate phone | **not checked** for public joins (D-A10). Staff add only returns the advisory `possibleDuplicate` flag. | |

All failures above roll back the transaction. 4xx are not persisted to `error_log`. A 5xx is logged at error level and persisted.

**Call next:** lock, load the waiting entries, `strategy.pickNext`, `applyAction(call)`, optionally validate `resourceId` (active, in this queue, not currently held by another `called` or `serving` entry, else 409 `RESOURCE_BUSY`), write the row, enqueue the `ready` notification (sequence = new `call_count`) and a `queue.noshow` job with `run_at = deadline`. If no entry is waiting: 409 `QUEUE_EMPTY`.

**Other actions** apply `applyAction`. Illegal transitions return 409 `ILLEGAL_TRANSITION` (the error `data` includes `from` and `action`). `recall` enqueues a new `ready` notification (new sequence) and a new no-show job. `serve` sets `started_at` if it was never set. Staff `cancel` records `cancelled_by='staff'`, and the customer's records `'customer'`.

**No-show expiry** (job `queue.noshow`, payload `{ entryId, callCount }`, dedupe key `noshow:<entryId>:<callCount>`): lock the queue, reload the entry. Three cases:
1. `status <> 'called'` or `call_count <> payload.callCount`: the job is stale (recall, serve, skip or cancel happened). It is a no-op and completes.
2. `status = 'called'`, `call_count` matches, and `Clock.now() >= no_show_deadline_at`: apply `noShow`, set the notification rows for this entry's pending `ready` to `skipped`, publish `QueueChanged`.
3. `status = 'called'`, `call_count` matches, but `Clock.now() < no_show_deadline_at` (the app clock is slightly behind the DB clock that claimed the job, or a test clock is in use): the handler **re-enqueues the same job** with `run_at = no_show_deadline_at + 1 second` and the same dedupe key (the current job is `done` by then, so the partial unique index does not conflict), then completes. It never discards a live deadline.

Safety net: the sweeper (9.5) also runs `noshow.recover`, selecting `called` entries with `no_show_deadline_at < now() - interval '1 minute'` (served by the partial index on `no_show_deadline_at`) and enqueuing a fresh `queue.noshow` job for each (deduped), so an entry cannot stay `called` forever even if a job row was lost.

## 9. Notification layer

### 9.1 Interface and registry

```
interface NotificationChannel {
  readonly key: string;                                          // 'web-push', 'console', later 'whatsapp', 'sms'
  isEnabled(): boolean;                                          // configured (e.g. VAPID present)
  isReady(entry: NotifiableEntry): Promise<boolean>;             // has a usable target (subscription, phone...)
  send(message: RenderedNotification, target: NotifiableEntry): Promise<ChannelResult>;
}
type ChannelResult = { ok: true } | { ok: false; retryable: boolean; reason: string; goneTargets?: string[] };
```

Channels are provided through the multi-provider token `NOTIFICATION_CHANNELS`. The `NotificationService` receives the array and indexes it by `key`. Adding WhatsApp is one new class plus one provider entry, with no change to the engine, jobs or dispatcher (AC-4.3 test registers a fake channel). `RenderedNotification` is `{ type, title, body, url, locale }`, produced by the i18n service, so channels carry no copy.

Shipped channels: `web-push` (9.3) and `console` (logs the rendered message at info level with the entry code; registered only when `NOTIFICATION_CONSOLE=true`, which defaults to true outside production). The effective channel set for a tenant is: `registered and enabled` intersected with `notification_setting.enabled_channels`.

### 9.2 Types, per-business settings, triggers

- `joined`: enqueued by Join. Because a push subscription does not exist at join time (the customer subscribes on the status page afterwards), the web-push channel's `isReady` is false then and no row is created. When a subscription is registered, `NotificationService.reconcile(entry)` runs (idempotent via the unique key) and enqueues `joined` if the entry is `waiting` or `called`, `approaching` if it currently meets the threshold and was not within it at join, and `ready` if the entry is `called` with no `ready` row for the current `call_count`. The console channel is always ready and fires at join.
- `approaching`: raised by the `queue.evaluate` job (9.5) for `waiting` entries where `isApproaching(...)` holds and `within_threshold_at_join` is false.
- `ready`: raised in the same transaction as `call` and `recall`.
- Settings: `notification_setting.enabled_types` filters types (a type that is switched off creates no rows). `enabled_channels` filters channels. The thresholds are per queue (`approaching_threshold_positions`, `approaching_threshold_minutes`).
- Idempotency: `NotificationService.enqueue` does `INSERT ... ON CONFLICT (entry_id, type, channel, sequence) DO NOTHING`. A conflict means "already handled", so it creates no job. The delivery job's `dedupe_key` is `notify:<notificationId>`.

### 9.3 Web push channel

- VAPID: `web-push.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY)` once at module init. The public key is served by `GET /public/vapid-key`. The private key lives only in env.
- Subscription registration (`PUT /public/entries/:token/push-subscription`, body `{ endpoint, keys: { p256dh, auth } }`):
  - `endpoint`: required, string, https URL, max 2048 chars, the scheme must be `https` and the match runs on the parsed `new URL(endpoint).hostname` (lower-cased) against the comma-separated allow-list `PUSH_ENDPOINT_ALLOWLIST` (default `fcm.googleapis.com,updates.push.services.mozilla.com,web.push.apple.com,*.notify.windows.com`). An entry without a wildcard matches the hostname exactly. An entry starting with `*.` matches any hostname that ends with `.` plus the rest and has **one or more** extra labels on a dot boundary (`*.notify.windows.com` matches `wns2-par02p.notify.windows.com` and `a.b.notify.windows.com`, but not `notify.windows.com` itself and not `evilnotify.windows.com`). URLs with credentials (`user:pass@`), a non-default port, or an IP-literal host are rejected. This blocks server-side request forgery, since the server will POST to this URL. Failure: 400 `PUSH_ENDPOINT_INVALID`. At registration the server stores `token_enc = encrypt(entryToken)` (the controller has the token from the URL; `EntryTokenCrypto` in `notifications/entry-token-crypto.ts` does AES-256-GCM with `ENTRY_TOKEN_ENC_KEY`, a fresh random 12-byte IV per row). At send time the channel decrypts it to build the click URL `/t/<token>`; if decryption fails (key rotated), the subscription is deleted and treated as `no_target`. Rows are removed by cascade and by anonymise, so ciphertext never outlives the entry.
  - `keys.p256dh` and `keys.auth`: required base64url strings, max 128 and 64 chars.
  - The entry must be `waiting`, `called` or `serving` (else 409). At most 3 subscriptions per entry (the oldest is replaced). Upsert on `(entry_id, endpoint)`. After saving, `reconcile` runs.
- Payload (Angular service-worker format, so `ngsw` displays it without custom service-worker code):

```
{ "notification": { "title", "body", "icon": "/assets/icons/icon-192.png", "badge": "/assets/icons/badge-72.png",
    "vibrate": [200,100,200], "tag": "inline-<entryId>", "renotify": true, "requireInteraction": <type==='ready'>,
    "data": { "onActionClick": { "default": { "operation": "navigateLastFocusedOrOpen", "url": "/t/<decrypted token>" } } } } }
```
- Send options: `TTL` 3600 seconds for `ready` and `approaching`, 600 for `joined`; `urgency: 'high'` for `ready` and `approaching`, `'normal'` for `joined`.
- Result mapping: HTTP 201 -> ok. 404 or 410 -> delete that subscription (`goneTargets`), non-retryable. 429 and 5xx and network errors -> retryable. 400, 401, 403 (usually VAPID or payload problems) -> non-retryable, logged at error level. A notification is `sent` if at least one subscription succeeded. If the entry has no subscriptions left at delivery time, the row is `skipped` with `last_error='no_target'`.

### 9.4 Delivery, status and retries

Job `notification.deliver` (payload `{ notificationId }`) handler:
1. Load the notification and entry through the tenant-scoped repository (the job row carries `tenant_id`). If the entry is anonymised or missing: mark `skipped` (`entry_gone`).
2. Staleness check: `ready` is valid only if the entry is `called` and `call_count` equals `sequence`. `approaching` is valid only if `waiting`. `joined` is valid only if `waiting` or `called`. Otherwise `skipped` (`stale`).
3. Render the text through `I18nService` using the entry locale, and build the URL.
4. Call `channel.send`. Update `attempts`, `status`, `sent_at`, `last_error`.
5. Retryable failure: the handler throws a `RetryableJobError`, and the job runner re-queues the job with backoff (9.5). On the final attempt the notification is set to `failed` and the job to `dead`. Non-retryable failure: set `failed`, complete the job (no retry).

### 9.5 Jobs and scheduler

```
interface JobQueue {
  enqueue(job: { tenantId, type, payload, runAt?, dedupeKey?, maxAttempts? }, manager?: EntityManager): Promise<void>;  // manager = join caller's transaction
  claim(limit: number, workerId: string): Promise<Job[]>;
  complete(id: string): Promise<void>;
  fail(id: string, error: string, retryAt: Date | null): Promise<void>;   // null retryAt -> dead
  cancelPendingByEntry(tenantId: string, entryId: string, manager?: EntityManager): Promise<number>;  // anonymise (12)
  cancelPendingByQueue(tenantId: string, queueId: string, manager?: EntityManager): Promise<number>;  // queue hard delete (7.1)
}
```

The two cancel methods are the only way other modules remove jobs, and both are single statements in `postgres-job-queue.ts` that always include `tenant_id`: `DELETE FROM job WHERE tenant_id = $1 AND status = 'pending' AND payload->>'entryId' = $2` and the same with `payload->>'queueId' = $2`. They return the number of deleted rows. Every job payload that concerns an entry carries `entryId` (and `queue.evaluate` carries `queueId`), which is what makes them work. A job that is already `running` is not touched; its handler re-checks state and is a no-op (anonymised or missing entries are handled in 9.4 and 8.2).

`PostgresJobQueue` is the only implementation, bound to the `JOB_QUEUE` token. A BullMQ implementation later binds to the same token. `enqueue` is one statement, and the conflict clause must repeat the partial-index predicate or Postgres cannot infer the index:

```
INSERT INTO job (tenant_id, type, payload, run_at, dedupe_key, max_attempts, status)
VALUES ($1, $2, $3, COALESCE($4, now()), $5, COALESCE($6, 5), 'pending')
ON CONFLICT (dedupe_key) WHERE status = 'pending' AND dedupe_key IS NOT NULL DO NOTHING
```

For `cleanup:*` keys, which also have the wider second unique index (3.2), the same statement is used with `ON CONFLICT DO NOTHING` (no target), which covers any unique violation. `enqueue(..., manager)` runs on the caller's transaction manager so the job commits or rolls back with the business change. `claim` is one statement:

```
UPDATE job SET status='running', locked_at=now(), locked_by=$1, attempts=attempts+1, updated_at=now()
WHERE id IN (SELECT id FROM job WHERE status='pending' AND run_at <= now()
             ORDER BY run_at LIMIT $2 FOR UPDATE SKIP LOCKED)
RETURNING *
```

`JobRunnerService` (`@nestjs/schedule` `@Interval(JOB_POLL_MS)`, default 2000):
- Guard against re-entrancy with an in-process `running` flag. Skipped entirely when `JOBS_ENABLED=false` (set in tests that drive handlers directly).
- Claims up to `JOB_BATCH_SIZE` (10), runs handlers concurrently with `Promise.allSettled`, resolved from a registry keyed by `job.type`. An unknown type goes straight to `dead` with an error log.
- On success: `complete`. On exception: if `attempts < max_attempts`, retry at `now + min(5s * 2^(attempts-1), 5 min)`, logged at warn level. Otherwise `dead`, logged at error level.
- Reaper: every 60 seconds, in **one transaction**, two statements (crash recovery, safe because handlers are idempotent). A running job does not hold the pending dedupe key, so a newer `pending` job with the same key may exist, and flipping the stale row back to `pending` would raise `23505` on `UQ_job_dedupe_pending` and roll back the whole sweep forever. So first retire the stale rows that have a pending twin: `UPDATE job j SET status='done', completed_at=now(), updated_at=now() WHERE j.status='running' AND j.locked_at < now() - interval '5 minutes' AND j.dedupe_key IS NOT NULL AND EXISTS (SELECT 1 FROM job p WHERE p.dedupe_key = j.dedupe_key AND p.status = 'pending')` (the pending twin will do the same work). Then reset the rest: `UPDATE job SET status='pending', locked_at=NULL, locked_by=NULL, updated_at=now() WHERE status='running' AND locked_at < now() - interval '5 minutes'`. Rows with a null `dedupe_key` can never conflict. A job whose `attempts >= max_attempts` at reap time goes to `dead` instead of `pending` (third statement, same transaction, run before the reset). `jobs.int-spec.ts` covers: a stale running job with a pending twin is retired and the sweep still resets other stale jobs; a stale running job without twin returns to pending.
- Boot: nothing to rehydrate. All timers are rows, so a restart loses nothing (NFR-6).

Job types:

| Type | Payload | Created by | Handler |
|---|---|---|---|
| `notification.deliver` | `{notificationId}` | `NotificationService.enqueue` | 9.4 |
| `queue.noshow` | `{entryId, callCount}` | call, recall (run_at = deadline) | 8.2 |
| `queue.evaluate` | `{queueId}` | every mutation, in-transaction, deduped on `evaluate:<queueId>` while pending | load waiting entries and engine context, compute ETAs, raise `approaching` notifications. It keeps a per-queue in-memory map `lastEta[entryId] = {position, etaMinutes}` (the single owner of change detection; the broadcaster has none). If any waiting entry's value differs from the map (or the map has no record), it updates the map and publishes `QueueChanged` for the queue. The broadcaster always sends the full snapshot and an `entry:update` to every waiting entry for every `QueueChanged`. After a restart the map is empty, so the first evaluation publishes once, which is harmless. **Eviction:** when an evaluation finds that the queue has no waiting entries, it deletes that queue's map key; when it finds waiting entries it replaces the queue's inner map wholesale (so entries that left are dropped). The map therefore holds data only for queues that currently have waiting entries. |
| `maintenance.cleanup` | `{}` (tenant_id null) | sweeper (daily) | via `jobs/maintenance.sql.ts`: delete `done` jobs older than 7 days, delete `refresh_token` rows with `expires_at < now() - 7 days`. Dedupe key `cleanup:<yyyy-mm-dd UTC>`. |

A second `@Interval(JOB_SWEEP_MS)` sweeper, default 30000, runs these steps using only `jobs/maintenance.sql.ts` (the sole place with cross-tenant SQL; every statement selects ids and tenant ids and enqueues jobs, nothing else): (1) enqueue a deduped `queue.evaluate` for every active queue that has waiting entries and a minutes threshold, because ETA changes as time passes even without a mutation; (2) `noshow.recover` (8.2); (3) the daily cleanup. For (3) the sweeper first runs `INSERT ... ON CONFLICT DO NOTHING` with the key `cleanup:<date>`. Because the wider unique index (3.2) covers `pending`, `running` **and `done`** for `cleanup:%` keys, a completed cleanup blocks a re-insert for the same date, so it runs exactly once per UTC day and not on every sweep. The 7-day purge of `done` jobs removes old cleanup rows later, which is fine because the date in the key has changed by then.

## 10. WebSocket gateway

`realtime/realtime.gateway.ts`: Socket.IO namespace `/ws` (client path default `/socket.io`), CORS origin `CORS_ORIGIN`, `maxHttpBufferSize` 10 KB. Socket auth happens in a `handleConnection` check using the handshake `auth` object. There are two kinds of socket and the kind is fixed at connect time:

- **Dashboard socket:** `auth: { accessToken }`. The gateway verifies the JWT with `JwtService` (access secret), loads the user as in 5.3, and stores `socket.data = { kind:'staff', tenantId, userId, role }`. A timer disconnects the socket at the token `exp` (the client reconnects with a fresh token). The client then emits `queue:subscribe { queueId }`. The gateway loads the queue through the scoped repository with the socket's `tenantId`, and joins room `queue:<queueId>` only if it exists (otherwise ack `{ ok:false, code:'NOT_FOUND' }`). `queue:unsubscribe` leaves it.
- **Customer socket:** `auth: { entryToken }`. The gateway hashes the token and loads the entry. It joins room `entry:<entryId>` (the room name uses the id, so the token never appears in logs or room lists). `socket.data = { kind:'customer', entryId }`. Customer sockets cannot emit `queue:subscribe` (rejected). An anonymised or unknown token is rejected at connect with an `unauthorized` error and disconnect.
- Invalid or missing auth: the middleware calls `next(new Error('unauthorized'))`, which Socket.IO delivers as a `connect_error`.

Events (server to client):

| Event | Room | Payload |
|---|---|---|
| `queue:snapshot` | `queue:<id>` | full snapshot (7.3), debounced to at most one per 150 ms per queue |
| `entry:update` | `entry:<id>` | `{ status, position, waitingAhead, etaMinutes, estimatedStartAt, nowServing, resourceName, calledAt, graceDeadlineAt, queueState }`. On deletion: `{ status: 'deleted' }`, then the sockets in the room are disconnected. |

Flow: `QueueOperationsService` publishes `QueueChanged` after commit. `RealtimeBroadcaster` (subscribed to the bus) calls `QueueReadService.buildQueueView(tenantId, queueId)`, which loads the active entries once, runs the engine once, and returns both the dashboard snapshot and per-entry views. It emits one `queue:snapshot` and an `entry:update` to each affected entry room (all `waiting` entries, plus any entry in `entryIds`). Errors in broadcasting are caught and logged at warn level, and never affect the originating request.

Client-to-server: only `queue:subscribe` and `queue:unsubscribe` (dashboard sockets). Customers send nothing. Customer actions use REST.

## 11. Analytics

`analytics/analytics.sql.ts` holds parameterised SQL; every function takes `tenantId` first. Query parameters (validated by DTO): `from` and `to` as `YYYY-MM-DD` (default: last 7 days including today; max span 366 days, else 400 `RANGE_TOO_LARGE`; `from <= to`), optional `queueId` or `branchId` (verified to belong to the tenant, else 404), `groupBy` = `queue` or `branch` (summary only). Range boundaries are computed in the tenant timezone: `joined_at >= ($from::date)::timestamp AT TIME ZONE $tz AND joined_at < (($to::date) + 1)::timestamp AT TIME ZONE $tz`.

Summary (one row, or one per group), over entries joined in the range:

```
count(*)                                                                         AS joined
count(*) FILTER (WHERE status = 'served')                                        AS served
avg(extract(epoch FROM called_at - joined_at)/60)   FILTER (WHERE status='served' AND called_at IS NOT NULL)    AS avg_wait_min
avg(extract(epoch FROM completed_at - started_at)/60) FILTER (WHERE status='served' AND started_at IS NOT NULL) AS avg_service_min
count(*) FILTER (WHERE status = 'cancelled' AND call_count = 0)                  AS abandoned
count(*) FILTER (WHERE no_show_at IS NOT NULL)                                   AS no_shows
```

Rates are returned as fractions: `abandonmentRate = abandoned / joined` and `noShowRate = no_shows / joined` (null when `joined = 0`). Definitions are stated in the API docs and the UI help text: abandonment is cancelled-before-first-call, defined as `status='cancelled' AND call_count = 0` (including a customer deleting their entry while waiting; `call_count` is never reset, so a called, skipped, restored and then cancelled entry is not counted as abandoned, and `restore` keeping `called_at` agrees with it), and a no-show is any entry that ever hit `no_show_at`, even if staff restored it afterwards.

- Hourly: `extract(hour FROM joined_at AT TIME ZONE $tz)::int AS hour`, with `count(*) AS joined` and `avg_wait_min` per hour for served entries, grouped by hour. The response always fills 0..23. The "peak" is the hour with the highest `joined`.
- Daily: `date_trunc('day', joined_at AT TIME ZONE $tz)::date AS day` with joined, served, avg wait.
- Anonymised rows are included, since the aggregates use only timestamps and status.

Indexes used: `(tenant_id, queue_id, joined_at)` and `(tenant_id, branch_id, joined_at)`.

## 12. Customer data deletion

`QueueOperationsService.anonymiseEntry(tenantId, entryId, actor)`, shared by `DELETE /entries/:id` (actor `staff`) and `DELETE /public/entries/:token` (actor `customer`):

1. Lock the queue (entry-endpoint lock order from 8.2: unlocked read of `queue_id`, `lockQueue`, re-read). Load the entry. If `serving`: 409 `ENTRY_IN_SERVICE` (staff finishes the service first, then deletes). If already anonymised: staff call returns 200 as a no-op; the public call returns 404 (token is null).
2. If `waiting` or `called`, apply the `cancel` transition first (`cancelled_by` = actor), so analytics counts it as an abandonment.
3. Set `name`, `phone`, `email`, `notes`, `token_hash`, `client_request_id` to null, set `anonymised_at = now`.
4. Delete `push_subscription` and `notification` rows of the entry (cascade handles them, but the delete is explicit in the transaction), and call `JobQueue.cancelPendingByEntry(tenantId, entryId, manager)` (9.5) on the same transaction to delete the entry's pending `job` rows.
5. After commit: emit `entry:update { status:'deleted' }` and disconnect the room's sockets, and publish `QueueChanged` for the dashboard.

Result: the token URL returns 404, no personal data remains, and `display_code`, timestamps and status stay for analytics. Hard deletion is intentionally not offered. The error log never holds customer data (15), so there is no other copy. The status page tells the customer plainly that deletion also cancels their place in line.

## 13. Frontend (`apps/web`)

### 13.1 Structure and routes

```
src/app/
  core/       api.config.ts (apiUrl '/api'), guards/ (auth.guard, role.guard), interceptors/auth.interceptor.ts,
              services/ (auth.service, realtime.service, push.service, alerts.service, pwa.service, queue-api, public-api),
              i18n/ (i18n.service, translate.pipe, locales.ts), models/
  features/
    auth/{login,register}
    dashboard/ shell/, queues-overview/, queue-live/, setup/ (branches, queues, services, resources, share/QR),
               staff/, analytics/, settings/
    customer/{join, status}
  shared/components/{not-found, unauthorized, language-picker, notification-prompt}
assets/i18n/en.json     assets/icons/*   manifest.webmanifest   ngsw-config.json   proxy.conf.json
```

Routes in `app.routes.ts`: `''` redirects to `/dashboard`. `login` and `register` use `guestGuard`. `dashboard` uses `authGuard` and lazy-loads the shell with children: `''` (queues overview), `queues/:id` (live), `setup` (`roleGuard` O,M), `staff` (O,M), `analytics` (O,M), `settings` (O,M). Public: `q/:slug` (join) and `t/:entryToken` (status), both without guards. Also `unauthorized` and `**` (not found). The nginx config and dev server must serve `index.html` for these paths.

Environment: `environment.ts` becomes `{ production:false, apiUrl:'/api' }` and the prod file is the same with `production:true`. A **same-origin `/api` and `/socket.io`** setup is used everywhere: `ng serve` through `proxy.conf.json` (targets `http://localhost:3000`, `ws: true` for `/socket.io`), `serve:dist` through its built-in proxy (13.5), nginx through `proxy_pass`. This removes CORS and cookie-origin problems and makes the strict refresh cookie work. The VAPID key comes at runtime from `GET /public/vapid-key`.

### 13.2 Auth (adapted from the starter)

`auth.models.ts`: `UserRole = 'owner' | 'manager' | 'staff'`; user has `tenantId`, `name`, `tenant`. `auth.service.ts` keeps its token handling but adds `register` with business fields. `auth.interceptor.ts` attaches the Bearer token and `withCredentials` only for URLs under `apiUrl` that are not `apiUrl + '/public'`, so customer calls never carry staff credentials. The 401 refresh-and-retry logic is kept for `/auth/*`-excluded, non-public requests, with a fix: the starter's refresh failure path calls `logout()` without redirecting, and it now redirects to `/login`. `role.guard.ts` checks a `roles` array in route `data` against `user.role`.

### 13.3 Customer area

**Join (`/q/:slug`)**: loads `GET /public/queues/:slug` and renders a mobile-first single-column form: name (required), phone (shown if `phoneMode != 'hidden'`, labelled optional or required), email (if `emailMode='optional'`), service select (if `askService`), party size stepper (if `askPartySize`), and a language picker when more than one locale is supported. States: `state='closed'` (queue archived; the API returns 200 so the page can show "This queue is closed" with the business name) or `state='paused'` (message, no form), full (message, shown after a 409 `QUEUE_FULL`; a unknown slug shows the not-found screen). On submit it sends one `clientRequestId` for the lifetime of the form, disables the button, and on success navigates to `/t/:token`, and also writes `localStorage['inline.entry.<queueId>']` = token so a reload on the join page can offer "Go to your ticket". It shows `waitingCount` and the estimated wait, refreshed every 15 seconds.

**Status (`/t/:entryToken`)**: loads `GET /public/entries/:token`, connects the customer socket, and renders from the signal state: the large token code, a status headline, position, ETA ("about 12 min" or "You're next"), "Now serving", and for `called` a prominent "Go to <resource>" panel with a countdown to `graceDeadlineAt`. Buttons: "Cancel my place" (confirm dialog) and "Delete my data" (confirm dialog, explains the cancellation consequence). Terminal states (`served`, `cancelled`, `no_show`, `deleted`) show a friendly closing message. The page is keyboard and screen-reader friendly: status changes are announced in an `aria-live="polite"` region, buttons have visible focus, and colour is never the only state indicator.

Resilience: socket reconnects automatically. While disconnected the page polls `GET /public/entries/:token` every 10 seconds, and does one fetch on reconnect. A 404 renders a "link not valid or removed" screen.

**Notification prompt (`notification-prompt` component, on the status page).** `PushService.state` is computed once into one of:

| State | Detection | UI |
|---|---|---|
| `unsupported` | no `serviceWorker` or `PushManager` or `Notification`, or `SwPush.isEnabled` is false (dev mode) | small note: "Alerts work while this page is open" + enable in-page alerts button |
| `ios-needs-install` | iOS user agent (iPhone/iPad/iPod, or iPadOS desktop UA with touch) and not standalone (`navigator.standalone !== true` and not `matchMedia('(display-mode: standalone)')`) | card with steps "Tap Share, then Add to Home Screen, then open InLine from your Home Screen" (iOS 16.4+), with the keyed text |
| `can-subscribe` | permission `default` | button "Turn on notifications" (must be a user gesture) |
| `denied` | permission `denied` | explains how to re-enable in browser settings, falls back to in-page alerts |
| `subscribed` | subscription exists on the server | confirmation and a "Turn off" link |

Clicking the button calls `Notification.requestPermission()` through `SwPush.requestSubscription({ serverPublicKey })`, then `PUT /public/entries/:token/push-subscription` with `subscription.toJSON()`. Failure leaves the state at `can-subscribe` with a keyed error message.

**In-page alerts (`AlertsService`):** a transition to `called` triggers `navigator.vibrate([300,150,300,150,600])` (where supported), a short beep via Web Audio (the `AudioContext` is created and resumed on the user's first tap on the page, including the "enable alerts" button, to satisfy autoplay rules), and a title flash ("Your turn!" alternating with the original title every 1 second until `visibilitychange` shows the page). `approaching` triggers a shorter vibration and a single beep. A transition to `called` also shows a high-contrast on-screen banner. These also run when push is active, because the page may be open.

### 13.4 PWA

- `@angular/service-worker` registered in `app.config.ts` with `provideServiceWorker('ngsw-worker.js', { enabled: !isDevMode(), registrationStrategy: 'registerWhenStable:30000' })`.
- `ngsw-config.json`: `appData` version; `assetGroups`: `app` (prefetch: `/index.html`, `/manifest.webmanifest`, `/*.css`, `/*.js`) and `assets` (lazy, `updateMode: prefetch`: `/assets/**`, `/*.(svg|png|ico|webp|woff2)`). **No `dataGroups` for `/api` or `/socket.io`**, so the API is never cached by the service worker (live queue data must not be stale, and nothing personal gets cached). `navigationUrls` default plus excluding `/api/**` and `/socket.io/**`.
- `manifest.webmanifest`: name and short name "InLine", `start_url` "/", `scope` "/", `display` "standalone", `theme_color` and `background_color` brand values, icons 192, 512 and a maskable 512. `index.html` links the manifest and sets `theme-color`, `apple-touch-icon`, `apple-mobile-web-app-capable` and the viewport meta.
- Icons: `apps/web/scripts/generate-icons.mjs` (pinned dev dependency `pngjs`) draws simple brand-colour PNGs (192, 512, maskable 512, 180 apple-touch, 72 badge) into `src/assets/icons/`. The outputs are committed, and the script exists so they can be regenerated.
- **Per-entry manifest for iOS Home Screen.** On the status page the web app sets `<link rel="manifest">` to `/api/public/entries/<token>/manifest.webmanifest` at runtime. The response has `start_url` and `id` of `/t/<token>`, `scope` "/", and the same icons. This makes "Add to Home Screen" open the user's own ticket, which matters because an installed iOS PWA has storage separate from Safari. Real-device behaviour is not verifiable here (R2, listed as not verified). The fallback is that the installed app opens `/`, which redirects to `/dashboard` and shows login. The prompt text therefore also says "Keep your ticket link" and offers a "Copy link" button.

### 13.5 Dev and serving for push testing

The service worker is disabled under `ng serve`. To test push, `pnpm build:web` then `pnpm --filter web serve:dist`, which runs `apps/web/scripts/serve-dist.mjs` (Node built-ins only: static files from `dist/web/browser`, SPA fallback to `index.html`, proxy of `/api` and `/socket.io` including WebSocket `upgrade` to `API_ORIGIN`, default `http://localhost:3000`). Port `WEB_PORT` (default 4200). Chrome treats `http://localhost` as a secure context.

### 13.6 Dashboard

- **Shell:** top bar with tenant name, user and role, sign-out; side nav filtered by role.
- **Queues overview:** cards per queue with waiting count, "open live view" and pause or resume (`PATCH accepting_joins`).
- **Live view (`queues/:id`):** loads `GET /queues/:id/live`, then connects the staff socket and subscribes. Columns: Waiting (position, code, name, phone, service, ETA, wait time, row actions: **cancel** and **delete** only; there is no per-row call button and no skip in this column because `waiting -> skipped` is not a legal transition, 8.1), Called (recall, start, serve, **skip**, cancel, with a grace countdown), Serving (serve). The only way to call someone is the top-level **Call next** button, which always calls the strategy's pick (FCFS keeps its meaning). Top actions: **Call next** (with an optional resource select), **Add customer** dialog, and a resources strip with availability toggles. A "Skipped / No-show" drawer lists recent skipped and no-show entries with a Restore action (end or original place). A notification status badge per entry reads `GET /entries/:id/notifications` on demand.
- **Setup:** branch list, queue form (all config fields, with the phone and email modes, thresholds, grace, priority flag, strategy select showing `fcfs` only), services table, resources table, and a Share panel with the link, copy button, and QR image (fetched as a blob with the Bearer token and shown through an object URL, with PNG and SVG download buttons).
- **Staff:** table and create/edit dialog with role rules reflected in the UI (the server remains authoritative).
- **Analytics:** date range, queue/branch filter, KPI tiles, an hourly bar chart (plain SVG/CSS bars, no chart library), and a daily table.
- **Settings:** business profile and notification settings.

### 13.7 i18n (web)

`I18nService` (signal-based): `locale()` signal, `t(key, params?)`, `load(locale)` fetching `assets/i18n/<locale>.json` (cached, with `en` as a fallback dictionary always loaded). Keys are flat and dotted (`join.title`, `status.position`, `notify.ready.title`, `errors.QUEUE_FULL`). Interpolation uses `{{name}}`. Plurals use `key.one` / `key.other` selected by `Intl.PluralRules(locale)`. Dates and numbers use `Intl` with the active locale. `TranslatePipe` (`{{ 'key' | t: {n: 3} }}`) is pure=false-safe via the signal. **One source for enabled locales:** the API env `SUPPORTED_LOCALES`. The web reads `supportedLocales` from `GET /public/queues/:slug` (customer area) and from `GET /public/locales` (login, dashboard and language picker elsewhere) and has no locale list of its own. `locales.ts` holds only a static map of display labels in each language's own script (`{ en: 'English', hi: 'हिन्दी', mr: 'मराठी', ... }`) for pickers; a code that is enabled by the API but missing from the map shows the raw code. Adding a language is therefore: a JSON file in `assets/i18n/` (and `locales/<code>.json` for the API notification texts), plus the code in `SUPPORTED_LOCALES`; the label-map line is cosmetic. Locale resolution for the customer area: the saved choice (`localStorage['inline.locale']`), else `navigator.language` if supported, else the queue default. The chosen locale is sent as `locale` on join and via `PATCH /public/entries/:token`. The root element's `lang` attribute is updated on change. Unknown keys render as the key itself and log a console warning in dev.

## 14. Infrastructure

### 14.1 docker-compose.yml

Remove the `version` key. Services:
- `postgres`: `postgres:16-alpine`, `container_name: inline-postgres`, env `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` (defaults `inline`), ports `${POSTGRES_PORT:-5432}:5432`, volume `inline_pgdata`, healthcheck `pg_isready -U $${POSTGRES_USER} -d $${POSTGRES_DB}` (interval 5s, 10 retries), network `inline-network`.
- `api`: `container_name: inline-api`, build as today, `command: sh -c "node dist/database/migrate.js up && node dist/main"`, **`env_file: .env`** (so every variable in `.env`, including `JWT_SECRET`, `JWT_REFRESH_SECRET`, `ENTRY_TOKEN_ENC_KEY`, `PUBLIC_WEB_URL`, `CORS_ORIGIN`, the VAPID keys, `PUSH_ENDPOINT_ALLOWLIST`, `NOTIFICATION_CONSOLE`, `DEFAULT_PHONE_COUNTRY_CODE`, `SUPPORTED_LOCALES`, `REFRESH_REUSE_GRACE_SECONDS`, rate-limit, `LIMIT_*` and job variables, reaches the container) plus an `environment:` block that **only overrides three values**: `DATABASE_URL: postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}` (host `postgres`, not `localhost`), `NODE_ENV: production` and `PORT: 3000`. Because `NODE_ENV=production` activates the boot rule that rejects the example secrets (6.1), the README states: before `docker compose up`, generate `JWT_SECRET` and `JWT_REFRESH_SECRET` (each 32+ characters, different from each other) and `ENTRY_TOKEN_ENC_KEY` (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`) in `.env`, otherwise the api container exits 1 with the validation message. `docker compose config` validity (AC-5.2) is checked with a `.env` copied unchanged from `.env.example` (config validation does not boot the app). `depends_on: postgres: condition: service_healthy`; healthcheck `node -e "require('http').get('http://localhost:3000/api/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"`.
- `web`: `container_name: inline-web`, port `${WEB_PORT:-4200}:80`, `depends_on: api`.
- Volumes `inline_pgdata`; network `inline-network`. The Mongo service, volumes and OAuth vars are removed. `docker compose config` must validate (AC-5.2).

### 14.2 Web image / nginx

Dockerfile changes are specified in section 2 (workspace files copied in each install stage, `node:22-alpine`, copy of `dist/web/browser`). `nginx.conf` additions:
- `location /api/ { proxy_pass http://api:3000; proxy_set_header Host/X-Forwarded-For/X-Forwarded-Proto ... }`
- `location /socket.io/ { proxy_pass http://api:3000; proxy_http_version 1.1; Upgrade/Connection headers; proxy_read_timeout 3600s; }`
- The service-worker files must never be cached long: exact-match locations `= /ngsw-worker.js`, `= /ngsw.json`, `= /index.html`, `= /manifest.webmanifest`, `= /safety-worker.js` and `= /worker-basic.min.js` with `Cache-Control: no-cache`. Exact (`=`) locations take priority over the existing regex `\.(js|css...)$` location that sets `immutable` for a year. Because `add_header` inside a location replaces inherited headers, the security headers are repeated there.
- **No tokens in access logs, no referrer leak.** A new `apps/web/nginx-log.conf` is copied to `/etc/nginx/conf.d/00-inline-log.conf` (the default `nginx.conf` includes `conf.d/*.conf` inside `http`, so this file is at `http` scope). It contains: `map $request_uri $log_uri { ~^(?<pre>.*/(?:t|entries)/)[^/?]+(?<post>.*)$ "${pre}:token${post}"; default $request_uri; }`, `log_format inline '$remote_addr "$request_method $log_uri $server_protocol" $status $body_bytes_sent';`. The server block sets `access_log /var/log/nginx/access.log inline;` (and `error_log` stays at `warn`, which does not print request URIs for normal traffic). The `proxy_pass` locations do not log upstream URIs. The pattern covers `/t/<token>` and `/api/public/entries/<token>[/...]`. A shell check in the verification checklist requests `/t/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA` and greps the container's access log for that string (must be absent, `/t/:token` present). `add_header Referrer-Policy "no-referrer" always;` is set in the server block (and repeated in every location that has its own `add_header`), and helmet is configured with `referrerPolicy: { policy: 'no-referrer' }` in `main.ts`.
- The SPA fallback `try_files $uri $uri/ /index.html` stays, and covers `/q/*`, `/t/*` and `/dashboard/*`. `/health` stays.

### 14.3 `.env.example`

Remove all Mongo and OAuth variables. Keep the section structure. Contents (names, with comments and safe dev defaults):

```
NODE_ENV, PORT=3000, PUBLIC_WEB_URL=http://localhost:4200, CORS_ORIGIN=http://localhost:4200, CLIENT_URL=http://localhost:4200
DATABASE_URL=postgres://inline:inline@localhost:5432/inline
POSTGRES_USER=inline, POSTGRES_PASSWORD=inline, POSTGRES_DB=inline, POSTGRES_PORT=5432   (used by compose)
DB_SSL=false, DB_POOL_MAX=10, DB_LOGGING=false
JWT_SECRET, JWT_REFRESH_SECRET (placeholders), JWT_ACCESS_EXPIRY=15m, JWT_REFRESH_EXPIRY=7d, REFRESH_REUSE_GRACE_SECONDS=10
ENTRY_TOKEN_ENC_KEY=<dev base64 of 32 bytes; generate your own for production>
CLIENT_URL removed unless still read (see below)
BCRYPT_ROUNDS=10, RATE_LIMIT_TTL=60, RATE_LIMIT_MAX=300
VAPID_PUBLIC_KEY=, VAPID_PRIVATE_KEY=, VAPID_SUBJECT=mailto:admin@example.com   (run: pnpm vapid:generate)
PUSH_ENDPOINT_ALLOWLIST=fcm.googleapis.com,updates.push.services.mozilla.com,web.push.apple.com,*.notify.windows.com
NOTIFICATION_CONSOLE=true
JOBS_ENABLED=true, JOB_POLL_MS=2000, JOB_BATCH_SIZE=10, JOB_SWEEP_MS=30000
DEFAULT_LOCALE=en, SUPPORTED_LOCALES=en, DEFAULT_PHONE_COUNTRY_CODE=+91
LIMIT_BRANCHES=100, LIMIT_QUEUES=500, LIMIT_SERVICES_PER_QUEUE=200, LIMIT_RESOURCES_PER_QUEUE=500
SEED_DEMO_PASSWORD=Demo@12345
LOG_LEVEL=info, API_PORT=3000, WEB_PORT=4200
TEST_DATABASE_URL=postgres://inline:inline@localhost:5432/inline_test
```

`CLIENT_URL` stays only because the starter's `main.ts` reads it for CORS. `main.ts` is changed to read `CORS_ORIGIN` through config, and `CLIENT_URL` is deleted from the example if nothing reads it after the change (the implementer greps).

### 14.4 Scripts

Root `package.json`: `dev:api`, `dev:web`, `build:api`, `build:web`, `build:all`, `test` (`pnpm --filter api test && pnpm --filter web check:i18n`), `test:int` (`pnpm --filter api test:int`), `db:up` (`docker compose up -d postgres`), `db:migrate`, `db:migrate:revert`, `db:seed`, `vapid:generate`, `e2e:smoke` (`pnpm --filter api e2e:smoke`), `db:dev-pg` (`pnpm --filter api dev-pg`), `clean` (`node scripts/clean.mjs`), `docker:*` (use `docker compose`, not the legacy `docker-compose` binary).

**Where scripts live (because `.npmrc` has `shamefully-hoist=false`, a file can only import packages declared by its own package):** the root `scripts/` directory contains only `clean.mjs` (Node built-ins). `apps/api/scripts/` contains `e2e-smoke.mjs` (imports `socket.io-client`, `jsqr`, `pngjs`, `qrcode`), `dev-pg.mjs` (imports `embedded-postgres`) and `generate-vapid.js` (imports `web-push`); all those are api dependencies or devDependencies (1.1). `apps/web/scripts/` contains `serve-dist.mjs`, `check-i18n.mjs` (Node built-ins) and `generate-icons.mjs` (`pngjs`, a web devDependency).

`apps/api` scripts: `db:migrate` (`ts-node src/database/migrate.ts up`), `db:migrate:revert` (`... down`), `db:seed` (`ts-node src/database/seed.ts`), `vapid:generate` (`node scripts/generate-vapid.js`), `e2e:smoke` (`node scripts/e2e-smoke.mjs`), `dev-pg` (`node scripts/dev-pg.mjs`), `test` (jest unit config), `test:int` (jest integration config, needs Postgres). `ts-node` and `tsconfig-paths` are not needed beyond `ts-node` itself (added pinned as a dev dependency).

`apps/api/scripts/generate-vapid.js` calls `webpush.generateVAPIDKeys()` and prints `VAPID_PUBLIC_KEY=...` and `VAPID_PRIVATE_KEY=...` lines to paste into `.env`. It lives in `apps/api` because that is where `web-push` resolves.

## 15. Error handling and privacy

| Operation | Failure | Class | Caller receives | Logging |
|---|---|---|---|---|
| App boot: DB unreachable / env invalid | connection refused, missing secret | fatal | process exits 1 | error |
| Migration runner | SQL error | fatal. The failing migration's transaction rolls back (`transaction:'each'`) | exit 1 with the migration name | error |
| Auth: login | bad credentials | recoverable | 401 `INVALID_CREDENTIALS` (same message for unknown email and wrong password) | warn (no email in the message) |
| Auth: login | deactivated | recoverable | 403 `ACCOUNT_DISABLED` | warn |
| Auth: register | duplicate email (incl. race) | recoverable | 409 `EMAIL_TAKEN` | none |
| Auth: refresh | invalid, expired, unknown | recoverable | 401 `INVALID_REFRESH`, cookie cleared | none |
| Auth: refresh | revoked token presented within the 10 s grace window (concurrent refresh) | recoverable | 401 `INVALID_REFRESH`, family kept, cookie **not** cleared; client retries after 300 ms and again after 1 s before logging out | none |
| Auth: refresh | revoked token presented after the window (reuse) | recoverable | 401 `INVALID_REFRESH`, family revoked, cookie cleared | warn |
| Auth: logout | missing/invalid cookie | recoverable | 200, cookie cleared anyway | none |
| Auth: register | tenant slug collision after 3 retries | recoverable | 409 `SLUG_TAKEN` | none |
| Auth/staff | weak password | recoverable | 400 `PASSWORD_WEAK` | none |
| Staff | demote/deactivate/remove last owner | recoverable | 409 `LAST_OWNER` | none |
| Any dashboard route | missing or invalid token | recoverable | 401 `UNAUTHORIZED` | none |
| Any dashboard route | wrong role | recoverable | 403 `FORBIDDEN` | none |
| Any route | cross-tenant or unknown id | recoverable | 404 `NOT_FOUND` | none |
| Any route | validation | recoverable | 400 `VALIDATION` with field messages in `data` | none |
| Any route | throttled | recoverable | 429 | none |
| Entry actions | illegal transition | recoverable | 409 `ILLEGAL_TRANSITION` | none |
| Call next | empty | recoverable | 409 `QUEUE_EMPTY` | none |
| Join | repeated `clientRequestId` (checked first) | recoverable | 409 `ALREADY_JOINED` (no token) | none |
| Join | closed / full | recoverable | 409 `QUEUE_CLOSED` / `QUEUE_FULL` | none |
| Join / config | phone required or invalid, locale unsupported, service required | recoverable | 400 `PHONE_REQUIRED` / `PHONE_INVALID` / `LOCALE_UNSUPPORTED` / `SERVICE_REQUIRED` | none |
| Queue/service/resource config | slug taken or reserved, prefix taken, name taken, limit reached | recoverable | 409 `SLUG_TAKEN` / 400 `SLUG_RESERVED` / 409 `PREFIX_TAKEN` / `NAME_TAKEN` / `LIMIT_REACHED` | none |
| Push subscribe | endpoint not allow-listed / not https | recoverable | 400 `PUSH_ENDPOINT_INVALID` | none |
| No-show job | deadline not yet reached on app clock | handled | job re-enqueued at the deadline, never dropped | none |
| Any mutation | deadlock or serialisation failure | recoverable | retried up to 3 times, then 503 `RETRY` | warn on retry, error when exhausted |
| Any mutation | unexpected DB error | unrecoverable for the request | 500 `INTERNAL` with a generic message | error + `error_log` row |
| Post-commit broadcast | any error | swallowed | request already succeeded | warn |
| QR generation | library error | recoverable | 500 `QR_FAILED` | error |
| Push send | 404/410 | handled | subscription deleted, notification `failed` | info |
| Push send | 429/5xx/network | retryable | job retried with backoff, up to 5 attempts, then `failed`/`dead` | warn per retry, error at the end |
| Push send | 400/401/403 | non-retryable | notification `failed` | error (likely VAPID misconfiguration) |
| Job handler | exception | retryable up to `max_attempts` | job `pending` with backoff, then `dead` | warn / error |
| WebSocket connect | bad auth | recoverable | `connect_error: unauthorized` | none |
| WebSocket subscribe | queue not in tenant | recoverable | ack `{ok:false, code:'NOT_FOUND'}` | none |
| `error_log` write | any | swallowed | none | warn |

**Privacy rules.** Customer name, phone, email and tokens must not appear in logs or `error_log`. The logging interceptor logs method, scrubbed URL, status and duration only. The filter stores no request body and stores `meta.paramKeys` rather than values. Public GET responses contain only the requester's own data. Pino `redact` covers auth headers and cookies.

**Invariant ownership summary.**

| Invariant | Owner | Why that layer |
|---|---|---|
| Rows belong to the caller's tenant | scoped repository (query) + composite FKs (schema) | application filter for ergonomics, DB constraint as the backstop for bugs |
| Legal status transitions | engine state machine, called under the queue lock | pure and testable. A DB `CHECK` guards the value set only. |
| No double call and no duplicate ticket numbers | queue row lock (service) + unique `(queue_id, business_date, display_number)` | lock gives ordering. The unique index catches any bypass. |
| Notification sent once per (entry, type, channel, sequence) | DB unique index | the only race-proof place |
| One active job per dedupe key | partial unique index | same reason |
| Last owner cannot be removed | staff service in a locked transaction | not expressible as a simple constraint |
| Entry has a name unless anonymised | DB `CHECK` | cheap and absolute |
| Phone/email rules per queue | join validation (service) | depends on queue configuration |
| Token secrecy | `queue_entry` stores only `sha256(token)`. The single other copy is `push_subscription.token_enc`, AES-256-GCM encrypted with `ENTRY_TOKEN_ENC_KEY` and deleted with the subscription. The token is never logged and the plaintext exists only in the customer's URL, in memory during a request, and inside the encrypted push payload URL. There is no exception to this invariant. | service + crypto helper + logging |
| Pre-tenant lookups are the only unscoped queries | `*.resolver.ts` files + architecture test | keeps the exception list small and machine-checked |

## 16. Seed, tests and verification

### 16.1 Seed (`src/database/seed.ts`, `pnpm db:seed`)

Refuses to run when `NODE_ENV=production`. Idempotent: it upserts by natural keys (tenant slug, user email, queue slug, and (queue, name) for services and resources), runs in one transaction, and a second run changes nothing. All demo users use the password `SEED_DEMO_PASSWORD` (default `Demo@12345`), printed at the end and documented in the README.

| | Demo restaurant "Spice Garden" (slug `spice-garden`) | Demo salon "Glow Salon" (slug `glow-salon`) |
|---|---|---|
| Users | `owner@spicegarden.test` (owner), `manager@spicegarden.test`, `staff@spicegarden.test` | `owner@glowsalon.test`, `manager@glowsalon.test`, `staff@glowsalon.test` |
| Branch | "Main Street" | "City Centre" |
| Queue | "Dine-in", slug `spice-garden-dinein`, prefix `D` | "Walk-ins", slug `glow-salon-walkins`, prefix `S` |
| Asks | party size (max 12), service; phone `optional`, email `hidden` | service; no party size; phone `required`, email `optional` |
| Services | "Indoor" 45 min, "Patio" 60 min | "Haircut" 20, "Beard trim" 10, "Hair colour" 60, "Facial" 45 |
| Resources | 6 tables (type `table`, T1-T6, capacity 2/2/4/4/6/8) | 3 providers (Asha, Ravi, Meena; type `provider`) |
| Rules | default 45 min, grace 600 s, approaching by positions = 2, FCFS, priority off, daily reset | default 20 min, grace 180 s, approaching by minutes = 15 (positions null), FCFS, priority **on**, daily reset |

Both tenants use timezone `Asia/Kolkata` and locale `en`. No customer entries are seeded (the e2e script and manual testing create them).

### 16.2 Unit tests (jest, no DB)

Engine (`apps/api/src/engine/*.spec.ts`), covering AC-4.1:
- FCFS ordering by `queuedAt`, with an id tie-break; the priority extension point **on** (priority first, then FCFS) and **off** (priority ignored even when set).
- Positions after add, cancel, skip (entry leaves waiting), restore with `end` and `original` placement.
- ETA: capacity 1, 2 and n; zero active resources (null ETA); no resource rows (implicit capacity 1); mixed service durations; busy servers (`called` and partially elapsed `serving`); observed-duration blending (sample < 5 ignored, weight cap 0.5); an injected `now`.
- State machine: a table-driven test of every (status, action) pair, asserting legal ones yield the right patch and all others throw `IllegalTransitionError`. `noShow` before the deadline throws.
- `isApproaching`: positions only, minutes only, both, neither, null ETA.
- Strategy registry: unknown key throws.

Other unit tests: `phone.ts` normalisation, `slug.ts` (regex, reserved words, suffixing), password policy, timezone validator, `business-date.ts` around midnight and DST-free `Asia/Kolkata` plus one DST zone, token generation (length, uniqueness, hash), `EntryTokenCrypto` round trip and tamper detection, push endpoint allow-list matcher (exact, `*.` wildcard on dot boundary, `evilnotify.windows.com` rejected, non-https rejected, IP literal rejected), notification dispatcher with a **fake third channel** (AC-4.3), idempotent `enqueue` conflict path (mocked repository), retry/backoff calculation, refresh reuse-grace decision function (within and beyond the window), no-show handler case 3 re-enqueue (mocked job queue and fake `Clock`), `scrubUrl`, the pino `req` serializer (`logger.config.spec.ts`, no token in the output, 6.2), the refresh retry timing helper (300 ms then 1 s), phone normalisation of `0`, `00` and `+` prefixes and the default `ticketPrefix` for non-ASCII names, the architecture test patterns (a fixture file containing `manager.query(` outside the allow-list fails), API i18n key parity (`apps/api/src/i18n/locales/*.json` against `en.json`), and the tenancy architecture test (4, including the allow-list for `*.resolver.ts`).

**Jest configuration (apps/api).**
- `jest.config.js` (unit, `pnpm --filter api test`): `rootDir: '.'`, `testEnvironment: 'node'`, `roots: ['<rootDir>/src']`, `testRegex: '.*\\.spec\\.ts$'`, `transform: {'^.+\\.ts$': ['ts-jest', {tsconfig: '<rootDir>/tsconfig.json'}]}`, `moduleFileExtensions: ['ts','js','json']`, `setupFiles: ['<rootDir>/test/setup-env.ts']` (sets the required env vars with test values, `JOBS_ENABLED=false`).
- `jest.int.config.js` (integration, `pnpm --filter api test:int`): same transform, `roots: ['<rootDir>/test','<rootDir>/src']`, `testRegex: '.*\\.int-spec\\.ts$'`, `maxWorkers: 1` (suites share one database server and each creates its own schema), `testTimeout: 60000`, `globalSetup` that fails fast with a clear message when `TEST_DATABASE_URL` is unreachable.
- Both are excluded from the Nest build by `tsconfig.build.json` (section 2).

**Web i18n parity (no browser, no karma).** `apps/web/scripts/check-i18n.mjs` (Node built-ins only) loads `src/assets/i18n/*.json`, flattens keys, and exits 1 if any non-`en` file lacks a key present in `en.json` or has an extra key, or if a `{{param}}` set differs between a key's `en` and translated text. It also scans `src/app/**/*.{ts,html}` for `'literal.key' | t` and `t('literal.key')` usages and fails when a key is missing from `en.json`. Run as `pnpm --filter web check:i18n`, and it is part of the root `test`. With only `en.json` today it still validates key usage.

### 16.3 Integration tests (`pnpm --filter api test:int`, real Postgres)

The shared helper `test/db.ts` returns a `DataSource` bound to a fresh schema in `TEST_DATABASE_URL` and drops it afterwards. Suites:

- `migrations.int-spec.ts` (3.3).
- `tenancy.int-spec.ts`: this is the tenant isolation test (AC-4.2). Two tenants A and B are registered through the HTTP API (supertest on a Nest testing app with `JOBS_ENABLED=false`). B gets a branch, queue, service, resource, entry and staff user. With A's token: `GET`, `PATCH` and `DELETE` of each B id (branch, queue, service, resource, entry, staff) return 404. List endpoints never include B rows. `POST /queues` with B's `branchId`, `POST /queues/:B/services`, `POST /queues/:B/entries` and `POST /queues/:B/call-next` return 404. Analytics with B's `queueId` returns 404. A's analytics numbers exclude B's data. At the service level, every public method of the queue, branch, service, resource, entry and staff services is invoked with A's `tenantId` and B's ids and must reject or return empty. Raw FK backstop: inserting a `queue_entry` with tenant A and a queue of tenant B fails with `23503`. Gateway: a staff socket for A subscribing to B's queue gets `NOT_FOUND`. Resolvers: `PublicResolver.queueBySlug` for B's slug returns B's queue, and the test asserts that the services called afterwards always use `row.tenantId` (A's token against B's slug/entry endpoints is irrelevant because public routes ignore it). Push subscriptions: `token_enc` in the database never contains the plaintext token (assert `NOT LIKE '%' || token || '%'`).
- `queue-flow.int-spec.ts`: queue hard delete (a queue with services, resources, a ticket counter and zero entries deletes cleanly; with one entry it returns 409 `HAS_ENTRIES`; deleting a resource with references archives it and the queue's capacity then falls back to 1 when all resources are archived); `restore` keeps `called_at` and a called-skipped-restored-cancelled entry is not counted as abandoned in analytics; entry endpoints lock in the queue-then-entry order (two concurrent `skip` and `cancel` on the same called entry give one success and one 409, never a deadlock); public queue summary returns 200 `state:'closed'` for an archived queue, `paused` when `accepting_joins=false`, and `estimatedWaitMinutes`/`nowServing` per 7.2; join (with and without phone), call-next concurrency (two simultaneous calls, expect distinct entries and no duplicates), the full state flow, no-show expiry by invoking the job handler with an injected `Clock`, restore, anonymise (token 404, PII null, aggregates intact).
- `jobs.int-spec.ts`: claim with two concurrent runners over 50 jobs processes each exactly once (`SKIP LOCKED`, AC-4.4); backoff schedule; dead after max attempts; **reaper**: (a) a stale `running` job with a `pending` twin of the same `dedupe_key` is marked `done` and the reap transaction still succeeds and resets other stale jobs in the same sweep, (b) a stale `running` job without a twin returns to `pending`, (c) a stale job with `attempts >= max_attempts` becomes `dead`; `cancelPendingByEntry` and `cancelPendingByQueue` delete only `pending` rows of the right tenant (a job of another tenant with the same `entryId` survives).
- `notifications.int-spec.ts`: a fake channel failing twice then succeeding gives `sent` with `attempts=3`; always failing gives `failed`; a repeated `enqueue` of the same (entry, type, channel, sequence) sends once (AC-4.5); a 410 result deletes the subscription.
- `auth-roles.int-spec.ts`: staff gets 403 on queue config and staff management; the last owner cannot be demoted, deactivated or removed (AC-4.7); refresh rotation; two simultaneous refreshes with the same cookie: one succeeds, the other gets 401 and the family stays valid (the winner's new token still refreshes); reuse after the grace window (injected `Clock`) revokes the family; logout with an expired access token and a valid cookie returns 200, revokes the row and sends a `Set-Cookie` that clears `refreshToken` with `Path=/api/auth`.
- `public-throttle.int-spec.ts`: 30 distinct tokens polling at 6 requests per minute from one IP never receive 429; one token above 60 requests per minute does; join allows 60 per minute per IP.
- `system-jobs.int-spec.ts`: `maintenance.cleanup` with `tenant_id` null inserts, claims and completes; the sweeper called 10 times in a row on the same date leaves exactly one `cleanup:<date>` row; a `queue.noshow` job claimed before the app `Clock` reaches the deadline re-enqueues itself and later applies `no_show`; `noshow.recover` re-creates a lost job.
- `join.int-spec.ts`: a repeated `clientRequestId` returns 409 `ALREADY_JOINED` even when the queue has since become full; two joins with the same phone both succeed; the staff add of a duplicate phone returns `possibleDuplicate: true`.

**If Docker is unavailable** (the check is `docker info`; the daemon state is unverified), the ladder is:
1. Start Postgres through Docker (`docker compose up -d postgres`).
2. If `pg_ctl` or a Windows Postgres service already exists, create a database `inline_test` there.
3. Use the `embedded-postgres` npm package (real Postgres binaries, Windows supported, no Docker). `apps/api/scripts/dev-pg.mjs` (`pnpm db:dev-pg`) starts it on port 54329 with data dir `.pgdata/`, and `TEST_DATABASE_URL` points to it. This verifies migrations and `SKIP LOCKED` faithfully.
4. Only if all of those fail: `pg-mem` runs the unit-level tenancy and service tests, with the schema created from entity metadata (`synchronize` in the test helper only). The report must then say that **real migrations were not verified** and list what pg-mem cannot cover (`SKIP LOCKED`, row locks, partial and composite FK behaviour, concurrency).

### 16.4 End-to-end verification procedure (Windows)

`apps/api/scripts/e2e-smoke.mjs` (run as `pnpm e2e:smoke` from the root, which delegates to `pnpm --filter api e2e:smoke`; Node global `fetch` plus the api devDependencies `socket.io-client`, `jsqr`, `pngjs`, `qrcode`) runs the whole flow against a running API and prints a pass/fail line per step, exiting non-zero on failure. It uses a random email and slug each run.

Starting and stopping servers as background processes (PowerShell; launch `node` directly, not `pnpm`, so the PID is the real server and `Stop-Process` actually ends it):

```
pnpm db:up (or the embedded Postgres), then: pnpm db:migrate && pnpm db:seed
pnpm build:api; pnpm build:web
New-Item -ItemType Directory -Force .tmp | Out-Null
$api = Start-Process node -ArgumentList "dist/main.js" -WorkingDirectory apps\api -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput ..\..\.tmp\api.out.log -RedirectStandardError ..\..\.tmp\api.err.log
$api.Id | Out-File .tmp\api.pid
$web = Start-Process node -ArgumentList "scripts/serve-dist.mjs" -WorkingDirectory apps\web -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput ..\..\.tmp\web.out.log -RedirectStandardError ..\..\.tmp\web.err.log
$web.Id | Out-File .tmp\web.pid
# wait for readiness (up to 30 tries, 1 s apart): GET http://localhost:3000/api/health -> 200; GET http://localhost:4200/ -> 200
pnpm e2e:smoke
# always, even on failure:
taskkill /PID <api pid> /T /F ; taskkill /PID <web pid> /T /F     # /T also ends child processes
# confirm ports are free: Get-NetTCPConnection -LocalPort 3000,4200 -ErrorAction SilentlyContinue   (expect nothing)
# then stop the DB if this run started it (docker compose stop postgres, or kill the embedded Postgres pid), and remove .tmp
```

The `.env` for the run needs the `JWT_*` secrets and `NOTIFICATION_CONSOLE=true`. Real push needs VAPID keys from `pnpm vapid:generate`. For a faster no-show check, the smoke script creates its queue with `noShowGraceSeconds=30` (the DTO minimum) and waits for the poller.

The smoke script's steps map to the acceptance criteria. Entries are named explicitly so the counts add up: **E1** (name only), **E2** (name and phone), **E3**, **E4**, **E5** (name only), joined in that order in step 3. The queue has two resources R1 and R2, so two calls can run at once.
1. Register a business, then check the tenant, owner and default branch via `GET /auth/me` and `GET /branches` (AC-3.1).
2. Create a queue (grace 30 s, approaching positions 1), a service, resources R1 and R2. `GET /queues/:id/qr` returns a PNG signature (`89 50 4E 47`); the script decodes the PNG with `pngjs` + `jsqr` and asserts the decoded text equals `${PUBLIC_WEB_URL}/q/${slug}`; the SVG variant is compared for equality with `QRCode.toString(url, {type:'svg'})` produced in the script from the same URL (AC-3.2).
3. Public: `GET /public/queues/:slug` (`state:'open'`); join with an empty name returns 400; join E1 name-only returns code `<prefix>-001`; join E2 with name and phone, then E3, E4, E5 (AC-3.3).
4. Connect a customer socket for E2. Assert the initial `entry:update` with position 2. **Cancel E1** (staff) and assert a new update with position 1 within 2 seconds (AC-3.4). Assert exactly one `approaching` notification row (console channel) for E2 (E2 joined at position 2, outside the positions-1 threshold, and is now inside it) (AC-3.8).
5. Fire two concurrent `call-next` requests (one with `resourceId` R1, one with R2). They must call **E2 and E3** (different entries, no duplicates); assert the queue state matches. Assert E2's socket gets `status: 'called'` within 2 s and that E2's `ready` notification row is `sent` (AC-3.5).
6. Start and serve **E2**, then check `started_at` and `completed_at` through `GET /queues/:id/entries?status=served` (AC-3.6).
7. **E3** (called, holds R2) is left untouched: wait up to 45 s for the poller to set `no_show`, then restore it with placement `end` and check the status is `waiting` (AC-3.9).
8. Analytics summary shows `served >= 1`, non-null averages, `noShowRate > 0`, and the hourly bucket of the current hour in the tenant timezone has `joined > 0` (AC-3.7).
9. Customer delete: `DELETE /public/entries/:token` for **E4** (still waiting, becomes cancelled and anonymised), then `GET` the same token returns 404 and the staff entry listing shows `name: null` for it. Staff `DELETE /entries/:id` for **E5** (AC-3.10). E3 remains waiting; nothing else is left to account for (E1 cancelled, E2 served, E3 waiting, E4 and E5 anonymised).
10. Roles: a staff user gets 403 on `POST /queues` (AC-4.7).
11. Logging check (when the web container or nginx is under test): no log line contains an entry token (see 14.2).

UI and PWA checks that can be done without a physical device: the production build output contains `ngsw.json`, `ngsw-worker.js` and `manifest.webmanifest`; `GET http://localhost:4200/q/<slug>` and `/t/<x>` return `index.html` (SPA fallback); the build output has lazy chunks for the dashboard, join and status routes (AC-1.3). If Playwright or a Chromium is available, a headless pass of join and status is added but is not required. **Not verifiable here and reported as such:** real push delivery on physical iOS and Android devices, the iOS Home Screen install behaviour, production HTTPS behaviour, and the visual quality of the screens on real phones.

### 16.5 Build verification

`pnpm install`; `pnpm build:api`; `pnpm build:web`; `pnpm --filter api test`; `pnpm --filter web check:i18n`; `pnpm --filter api test:int`; `docker compose config`; then repository greps: `mongo`, `mongoose`, `oauth`, `google`, `github` (excluding docs history) and the brand strings from section 2 must return nothing relevant.

## 17. docs/architecture.md outline

1. Purpose and product principle (one engine, configuration not forks).
2. System context diagram (ASCII): browsers (dashboard, customer PWA) -> nginx -> API -> Postgres. Push services -> customer device.
3. Repository layout and module map (section 6).
4. Data model: ER overview, table purposes, lifecycle timestamps, the anonymisation policy, the reserved columns for the consumer platform (`branch.latitude/longitude`, `queue.discovery_visibility`, `queue_entry.customer_id`).
5. Tenancy: the three layers, composite FKs, scoped repository, 404 policy, the isolation test, RLS as a future option.
6. Auth: tokens, claims, refresh rotation and reuse detection, roles table, why OAuth was removed and how it could return.
7. Queue engine: state machine diagram, strategy interface, how to add a strategy (steps), priority extension point, ETA algorithm with a worked example, locking and concurrency.
8. Notifications: channel interface, how to add a WhatsApp or SMS channel (steps: implement `NotificationChannel`, provide it, add the key to settings), types, idempotency, retries, delivery status, Web Push details, VAPID, iOS limitation (iOS 16.4+, installed PWA only, HTTPS), the in-page fallback.
9. Jobs and scheduler: `JobQueue` interface, Postgres implementation, `SKIP LOCKED`, job types, how to swap in BullMQ.
10. Realtime: gateway, room model, auth for staff vs customers, event catalogue.
11. i18n: web and API key files, fallback chain, how to add a language (add the two JSON files and add the code to the API env `SUPPORTED_LOCALES`, which is the single source the web reads from `/public/locales`; optionally add a display label to `locales.ts`; run the parity test), the dashboard-strings migration rule (18), notes for Indian scripts (fonts, `lang` attribute).
12. Analytics definitions (the exact formulas in section 11).
13. Data deletion and privacy.
14. Operations: environment variables, migrations (create, run, revert), seed, Docker, nginx and service-worker cache rules, scaling notes (Socket.IO adapter, multiple API instances).
15. Testing and verification (what exists, how to run, what is not verified).
16. Future hooks: consumer discovery platform, remote joining, WhatsApp and SMS, appointment and table strategies, billing/plan enforcement, RLS.
17. Known limitations and backlog (items in 18).

## 18. Out of scope / backlog (from this design)

Forced password change for newly created staff, email delivery (invites and password reset), **dashboard strings to keys** (D-A7; migration rule: every label or error message added to a dashboard template in this scope already goes through `| t` with a key in `en.json`, only static headings and button text already written as literals remain, and the follow-up task converts those remaining literals so a staff-language file becomes possible), Postgres RLS (D-A8), Socket.IO multi-instance adapter, platform admin console, chart library, per-entry out-of-order calling, opening-hours storage and enforcement (the column was dropped from the MVP), tenant slug editing (D-A9), storing recoverable tokens for join retry (7.2 limitation), web unit tests with karma (D-A11), a staff-side phone-duplicate hard guard (D-A10).

## 19. Responses to design review (`design-review.md`)

### 19.1 Review round 2 (20 findings, this revision)

All 20 are addressed; none ignored or backlogged except the stated part of 20.

| # | Resolution |
|---|---|
| 1 | Addressed (13.6). Waiting rows offer cancel and delete only. Skip stays in the Called column. The only call control is the top-level Call next button (optional resource select); there is no per-row call button. |
| 2 | Addressed (2, 14.4, 1.1). `e2e-smoke.mjs`, `dev-pg.mjs`, `generate-vapid.js` live in `apps/api/scripts/`; root scripts delegate with `pnpm --filter api`; only `clean.mjs` (built-ins) stays in root `scripts/`; `socket.io-client` is an api devDependency pinned to the same 4.x as web. |
| 3 | Addressed (4, 6, 9.5). `entries/queue-lock.repository.ts` with `lockQueue` and `nextTicketNumber` (exact SQL); `JobQueue.cancelPendingByEntry` (and `cancelPendingByQueue` for finding 5); `http-exception.filter.ts` named in the allow-list; the architecture test matches `/\.(query|createQueryRunner)\(/`, `InjectRepository(` and `getRepository(`. |
| 4 | Addressed (9.5). Two-statement reaper in one transaction: retire stale rows that have a pending twin, then reset the rest (plus dead for exhausted attempts); cases added to `jobs.int-spec.ts`. |
| 5 | Addressed (7.1, 16.3). Queue hard delete removes counter, resources and services (and pending jobs) in one transaction after the zero-entry check; leftover `23503` maps to 409 `HAS_REFERENCES`; tested in `queue-flow.int-spec.ts`. |
| 6 | Addressed (7.2, 7.3, 13.3). `state` rules (closed returns 200 with `state:'closed'`, 404 only for unknown slug), `nowServing`, `estimatedWaitMinutes` (synthetic joiner through `estimateWaits`), `busyWith` defined. |
| 7 | Addressed (6.2, 14.2). pino `req` serializer with `scrubUrl` and a test; nginx `map`/`log_format` masking tokens in `conf.d`; `Referrer-Policy: no-referrer` in nginx and helmet; a log grep in the verification steps. |
| 8 | Addressed (14.1). `env_file: .env` plus an `environment:` block overriding only `DATABASE_URL`, `NODE_ENV`, `PORT`; README instruction for generating secrets before `docker compose up`; `docker compose config` is checked with a copied `.env.example`. |
| 9 | Addressed (5.3, 15). Retry after 300 ms and again after 1 s before logout. |
| 10 | Addressed (2). `@angular/service-worker` is installed at exactly the installed `@angular/core` version, like `@angular/build`. |
| 11 | Addressed (2). `test` and `lint` scripts are removed from `apps/web/package.json`. |
| 12 | Addressed (2). `files` and `include` are added to `tsconfig.app.json` unconditionally. |
| 13 | Addressed (2). `anyComponentStyle` 6kb warn / 12kb error; initial bundle error 1.5mb. |
| 14 | Addressed (1.1, 2). `engines.node` is `^20.19.0 \|\| ^22.12.0 \|\| >=24.0.0`. |
| 15 | Addressed (16.4). Entries E1 to E5 are listed and each step names its entry; end state accounted for. |
| 16 | Addressed (16.4, 1.1). `jsqr` and `pngjs` pinned as api devDependencies; the PNG is decoded and compared to the join URL; the SVG is compared with a locally generated one. |
| 17 | Addressed (3.2, 3.3, 7.1.1, 8.2). ASCII-only default prefix; phone `00`, `+`, single leading `0` rules; named constraints `UQ_queue_prefix_active_branch`, `UQ_service_name_active`, `UQ_resource_name_active` with a constraint-to-code map; `CHECK (capacity BETWEEN 1 AND 100)`; `business_date` semantics for `never` counters and the collision retry. |
| 18 | Addressed (7.1.1, 14.3). The fixed caps are replaced by env-configurable abuse guards `LIMIT_*` with generous defaults (100 / 500 / 200 / 500), documented as not product limits. |
| 19 | Addressed (3.2, 8.1, 8.2, 9.5, 11). `resource.archived_at` and capacity counting non-archived rows only; `restore` keeps `called_at`; abandonment is `cancelled AND call_count = 0`; entry endpoints lock queue first (unlocked read, lock, re-read); `lastEta` eviction. |
| 20 | Addressed except as stated (D-A7, 7.2, 13.7, 17, 18). D-A7 stays as a recorded deviation; "dashboard strings to keys" is in the backlog with the migration rule; the API env `SUPPORTED_LOCALES` is the single source for locales via `GET /public/locales` and `GET /public/queues/:slug`. Converting all dashboard literals is backlogged because the task fixes English for now and the customer-facing path is what the requirements need keyed. |

### 19.2 Review round 1 (21 findings, resolved in revision 2)

All 21 findings are addressed; none ignored. Backlogged parts are named with the reason.

| # | Resolution |
|---|---|
| 1 | Addressed. One behaviour: repeated `clientRequestId` -> 409 `ALREADY_JOINED`, no token. The 7.2 table row and paragraph agree. Added to the 8.2 validation table (with the order of checks: `clientRequestId` first) and to the section 15 table. |
| 2 | Addressed by keeping the names `api` and `web` (sections 1.1, 2). All `--filter api\|web` commands in the requirements ACs, root scripts and README work unchanged. |
| 3 | Addressed (5.1, 5.3, 15). Reuse grace window `REFRESH_REUSE_GRACE_SECONDS=10` (401 without family revocation inside it), row lock for concurrent refreshes, client-side shared in-flight refresh plus `BroadcastChannel`, `@Public()` cookie-driven logout, and `cookieOptions()` shared by `cookie()` and `clearCookie()`. |
| 4 | Addressed (4, 4.1). `AuthLookup`, `PublicResolver`, `JobResolver` in `*.resolver.ts` files, on the architecture-test allow-list, with the rule to continue with `row.tenantId`. |
| 5 | Addressed (3.1, 3.2, 9.5). `job.tenant_id` nullable with a CHECK allowing null only for `maintenance.%`; cleanup SQL isolated in `jobs/maintenance.sql.ts`; second unique index covering `pending`, `running`, `done` for `cleanup:%` keys, so cleanup runs once per UTC day. |
| 6 | Addressed (8.2, 9.5). Early-firing no-show job re-enqueues itself at the deadline with the same dedupe key; `noshow.recover` sweeper safety net. |
| 7 | Addressed (section 2, `angular.json` row). Exact edits for build, serve and extract-i18n builders, `main` -> `browser`, removed invalid options, `@angular/build` pinned to the Angular version, `@angular-devkit/build-angular` removed, test target deleted. |
| 8 | Addressed (section 2, 14.2). Both Dockerfiles copy `pnpm-workspace.yaml` and `.npmrc` in each install stage, install with `--filter`, use `node:22-alpine`, and the web image copies `dist/web/browser`. |
| 9 | Addressed (6.2). Public entry routes are throttled per token (60/min, cancel/delete 10/min); IP limits only for register, login, join (60/min), queue summary (120/min), vapid key (60/min). |
| 10 | Addressed. The public `ALREADY_IN_QUEUE` check is removed (D-A10). Staff add returns an advisory `possibleDuplicate` flag based on an exact normalised phone match. |
| 11 | Addressed. `push_subscription.token_enc` holds the token encrypted with AES-256-GCM under `ENTRY_TOKEN_ENC_KEY` (required env), decrypted at send time, removed with the subscription. The invariant table has no exception. |
| 12 | Addressed (5.2 and new 7.1.1 tables). Slug regex, length and reserved list, suffix and `SLUG_TAKEN` rules, `ticketPrefix` regex and per-branch uniqueness, timezone via `Intl.supportedValuesOf`, password policy (10 chars, 72 bytes, letter and digit), service/resource/branch limits and names. `opening_hours` is dropped from the MVP (column removed). |
| 13 | Addressed (1.1, 16.2, D-A11). No karma: web i18n parity is `apps/web/scripts/check-i18n.mjs` wired into `test`. `jest.config.js` and `jest.int.config.js` are specified with `rootDir`, `testRegex`, `transform`. The unverified Chrome availability is no longer a dependency. |
| 14 | Addressed (3.2). Tautological CHECK replaced with range CHECKs. |
| 15 | Addressed (9.5). `queue.evaluate` owns change detection; it publishes `QueueChanged` only when an ETA changed; the broadcaster always sends everything. |
| 16 | Addressed (9.5). `ON CONFLICT (dedupe_key) WHERE status = 'pending' AND dedupe_key IS NOT NULL DO NOTHING` is written out. |
| 17 | Addressed (9.3). Exact and `*.` semantics on the parsed hostname, https only, no credentials, port or IP literal. |
| 18 | Addressed (5.2). Slug `23505` is retried up to 3 times with a new slug, then 409 `SLUG_TAKEN`. Email conflict is not retried. |
| 19 | Addressed (1.1, section 2). Root `engines.node` was set to `>=20.19.0` in revision 2 and is tightened to `^20.19.0 \|\| ^22.12.0 \|\| >=24.0.0` in revision 3 (19.1 #14); Docker images use Node 22. |
| 20 | Addressed (D-A9). Recorded as a deliberate deviation from requirement A3; the queue slug remains editable, the tenant slug is read-only. |
| 21 | Addressed (3.2, 7.1). Phone search is an exact normalised match that uses the partial index; other search terms are name/code `ILIKE` within one queue. |
