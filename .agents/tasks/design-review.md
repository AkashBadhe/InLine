# Design Review: InLine Technical Design (revision 2)
Verdict: CHANGES_REQUESTED (0 HIGH, 8 MEDIUM, 12 NIT)
Reviewed: `.agents/tasks/design.md` against `task.md`, `requirements.md` and the starter code in the repo. The 21 findings from the first review are all resolved in the text. The findings below are new.

## Findings

### 1. MEDIUM: Dashboard offers "skip" on waiting entries, but the state machine has no `waiting -> skipped` (13.6 vs 8.1)
13.6 lists Waiting-row actions as "call ..., skip, cancel, delete". The 8.1 table allows only `call` and `cancel` from `waiting`. `skip` is legal only from `called` (also FR-19). A staff click on skip in the waiting column returns 409 `ILLEGAL_TRANSITION`. The "call" row action is also unclear: it "calls this entry's turn via `call-next` only", which can read as "a button on row N that calls row 1".
Fix: Replace the Waiting-row actions with "cancel, delete" only. Skip stays in the Called column. Say that the only call control is the top-level "Call next" button (with the optional resource select), and that there is no per-row call button.

### 2. MEDIUM: Root-level scripts import packages that do not resolve under the starter's pnpm settings (14.4, 16.3, 16.4)
`.npmrc` has `shamefully-hoist=false` (verified). `scripts/e2e-smoke.mjs` (needs `socket.io-client`, which is a web dependency), `scripts/dev-pg.mjs` (needs `embedded-postgres`, an api dev dependency) and `scripts/clean.mjs` are described as `scripts/...` with no package. If they live at the repo root, `import 'socket.io-client'` fails with `ERR_MODULE_NOT_FOUND`. 16.4 uses `pnpm e2e:smoke` at the root without saying where the file is.
Fix: Put `e2e-smoke.mjs` and `dev-pg.mjs` in `apps/api/scripts/` (api devDependencies: `socket.io-client`, `embedded-postgres`). Root scripts become `"e2e:smoke": "pnpm --filter api e2e:smoke"` and `"db:dev-pg": "pnpm --filter api dev-pg"`. Only `clean.mjs` (Node built-ins only) stays in root `scripts/`. Add `socket.io-client` to api devDependencies explicitly. Pin it to the same 4.x as the web app.

### 3. MEDIUM: Required raw SQL has no permitted home, and `JobQueue` lacks an operation that 12 needs (4, 8.2, 12)
Section 4's architecture test bans `InjectRepository(` and `dataSource.query(` outside `*.sql.ts`, `*.repository.ts`, `*.resolver.ts`, `postgres-job-queue.ts` and `maintenance.sql.ts`. But `QueueOperationsService` needs: the queue lock (`SELECT ... FOR NO KEY UPDATE`), the ticket counter upsert (`INSERT ... ON CONFLICT ... DO UPDATE ... RETURNING`), and, in step 4 of 12, a delete of pending jobs by `payload->>'entryId'`. None of these is on the scoped repository API, and `JobQueue` has only `enqueue/claim/complete/fail`, so there is no legal way to cancel jobs by payload. 6.2 also says `HttpExceptionFilter` is "listed in the allow-list", but the list in section 4 does not name it. The test pattern `dataSource.query(` also misses `manager.query(` and `queryRunner.query(`.
Fix: (a) Add `entries/queue-lock.repository.ts` with `lockQueue(manager, tenantId, queueId)` (exact SQL: `SELECT id FROM queue WHERE tenant_id=$1 AND id=$2 FOR NO KEY UPDATE`) and `nextTicketNumber(manager, tenantId, queueId, businessDate)` (the upsert from 8.2). (b) Add `cancelPendingByEntry(tenantId, entryId, manager)` to `JobQueue` (`DELETE FROM job WHERE tenant_id=$1 AND status='pending' AND payload->>'entryId'=$2`). (c) Add `common/filters/http-exception.filter.ts` to the allow-list explicitly. (d) Make the test match `/\.(query|createQueryRunner)\(/` and `InjectRepository(` and `getRepository(`, not only `dataSource.query(`.

### 4. MEDIUM: Job reaper can fail forever on the partial unique index (9.5, 3.2)
The reaper sets `running` jobs older than 5 minutes back to `pending`. `UQ_job_dedupe_pending` is unique on `dedupe_key WHERE status='pending'`, and a `running` job does not hold the key. If a worker crashed mid-job (for example `evaluate:<queueId>`), a later mutation legitimately enqueues a new `pending` job with the same key. When the reaper then flips the stale row to `pending`, the `UPDATE` raises `23505` and, as one statement, rolls back for every stuck job in that sweep. It repeats every 60 seconds and no stuck job recovers.
Fix: Write the reaper as two statements in one transaction. First mark conflicting stale rows as done: `UPDATE job j SET status='done', completed_at=now() WHERE j.status='running' AND j.locked_at < now() - interval '5 minutes' AND j.dedupe_key IS NOT NULL AND EXISTS (SELECT 1 FROM job p WHERE p.dedupe_key=j.dedupe_key AND p.status='pending')`. Then reset the rest: `UPDATE job SET status='pending', locked_at=NULL, locked_by=NULL WHERE status='running' AND locked_at < now() - interval '5 minutes'`. Add a case to `jobs.int-spec.ts`.

### 5. MEDIUM: Hard-deleting a queue fails with an FK error because services and resources are RESTRICT children (7.1, 3.1)
`DELETE /queues/:id` is "hard delete only if it has zero entries". `service` and `resource` reference `queue` with `ON DELETE RESTRICT` (3.1 says RESTRICT everywhere except two tables). A queue with any service or resource row but zero entries passes the "zero entries" check, then the delete raises `23503` and surfaces as a 500. `queue_ticket_counter` is also a RESTRICT child. Seeded and typically configured queues always have services or resources.
Fix: In one transaction after locking the queue and checking zero entries: `DELETE FROM queue_ticket_counter`, `DELETE FROM resource`, `DELETE FROM service` for that `(tenant_id, queue_id)`, then the queue. Map any remaining `23503` to 409 `HAS_REFERENCES`. Add this to the 7.1 row and to `queue-flow.int-spec.ts`.

### 6. MEDIUM: Customer-visible fields are undefined or contradictory (7.2, 7.3, 13.3)
- `state` is `open / paused / closed` but the text says "404 if inactive", and join returns 409 `QUEUE_CLOSED` when `is_active` is false. There is no rule for when `closed` is returned. 13.3 renders a "closed or paused" screen that an inactive queue can never reach.
- `nowServing` appears in the public entry view and `entry:update` with no definition (latest called code? one per resource? the entry in `serving`?).
- `estimatedWaitMinutes` "for a new joiner" has no algorithm. The engine only estimates for existing entries.
- `resources[].busyWith` in the 7.3 snapshot has no definition.
Fix: State: `state = 'paused'` when `accepting_joins=false`; `'closed'` when `is_active=false`, in which case `GET /public/queues/:slug` returns 200 with `state:'closed'` and no `services` (join returns 409 `QUEUE_CLOSED`). 404 is only for an unknown slug. `nowServing` = `display_code` of the `called` or `serving` entry with the greatest `called_at`, or null. `estimatedWaitMinutes` = `estimateWaits` run with one synthetic waiting entry appended (`queuedAt = now`, default service duration), reading the synthetic entry's ETA. `busyWith` = `display_code` of the `called`/`serving` entry whose `resource_id` is that resource, else null.

### 7. MEDIUM: Entry tokens are written to nginx and pino request logs, contradicting the "never logged" invariant (6.2, 14.2, 15)
Tokens are in URL paths (`/t/<token>`, `/api/public/entries/<token>`). Section 15 says "There is no exception to this invariant" and "the token is never logged". The design scrubs the URL in `LoggingInterceptor` and `error_log`, but (a) `nestjs-pino` (in the starter's `package.json`) logs `req.url` through `pino-http` automatically, and "pino uses the scrubbed URL" gives no mechanism; (b) the web nginx default `access_log` writes the full request line for every status poll and for `/t/<token>`, to container stdout/files.
Fix: (a) In `LoggerModule.forRoot`, set `pinoHttp.serializers.req = (req) => ({ id: req.id, method: req.method, url: scrubUrl(req.url) })` and test it. (b) In `nginx.conf` define, in `http` scope via `conf.d`, `map $request_uri $log_uri { ~^(.*/(?:t|entries)/)[^/?]+(.*)$ $1:token$2; default $request_uri; }` and `log_format inline '$remote_addr "$request_method $log_uri" $status $body_bytes_sent'; access_log /var/log/nginx/access.log inline;`. (c) Add `Referrer-Policy: no-referrer` in nginx and helmet so the token is not sent as a referrer.

### 8. MEDIUM: docker-compose environment list omits variables the API requires at boot (14.1, 6.1, 14.3)
6.1 makes `DATABASE_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `PUBLIC_WEB_URL` and `ENTRY_TOKEN_ENC_KEY` fatal if missing. 14.1 says the `api` service's environment is "mapped from `.env` including `DATABASE_URL`, JWT, VAPID, `PUBLIC_WEB_URL`, scheduler vars". "JWT" is ambiguous, and `ENTRY_TOKEN_ENC_KEY`, `CORS_ORIGIN`, `PUSH_ENDPOINT_ALLOWLIST`, `NOTIFICATION_CONSOLE`, `DEFAULT_PHONE_COUNTRY_CODE`, `SUPPORTED_LOCALES`, `REFRESH_REUSE_GRACE_SECONDS`, `NODE_ENV` and the rate-limit vars are not listed. A copied `.env.example` also makes the container (NODE_ENV=production) exit 1 on the "must not equal example default" rule, with no README note.
Fix: Use `env_file: .env` on `api` plus an `environment:` block that only overrides `DATABASE_URL` (host `postgres`), `NODE_ENV: production` and `PORT: 3000`. State that the README tells the user to generate `JWT_SECRET`, `JWT_REFRESH_SECRET` (each 32+ chars, different) and `ENTRY_TOKEN_ENC_KEY` before `docker compose up`, and that `docker compose config` validity (AC-5.2) is checked with a `.env` copied from `.env.example`.

### 9. NIT: Refresh retry timing after the grace-window 401 (5.3)
The loser of a concurrent refresh "retries once, by then holding the cookie". The retry can fire before the browser has stored the winner's `Set-Cookie`, so it presents the old token again, hits the grace branch again, and the user is logged out.
Fix: Specify retry after 300 ms, and one more after 1 s, before treating `INVALID_REFRESH` as a logout.

### 10. NIT: `@angular/service-worker` version not tied to the installed Angular version (1.1, 2)
Only `@angular/build` is pinned to the installed `@angular/core`. `pnpm add -E @angular/service-worker` resolves the newest 21.x, which can differ from the `^21.1.4` core.
Fix: Add `@angular/service-worker` at exactly the resolved `@angular/core` version (same as `@angular/build`).

### 11. NIT: Web `package.json` scripts still point at deleted targets (2)
The design deletes the `test` target in `angular.json` and the karma packages, but does not remove the `"test": "ng test"` script. `lint: ng lint` has no target in the starter either.
Fix: Remove `test` and `lint` from `apps/web/package.json` scripts (or replace `test` with `check:i18n`).

### 12. NIT: `tsconfig.app.json` edit is conditional on something the starter does not have (2)
The design says `files` becomes `["src/main.ts"]` "if it still lists `polyfills.ts`". Verified: the starter `tsconfig.app.json` has neither `files` nor `include`, so the condition is false and the file would compile every `.ts` under `apps/web`.
Fix: State: add `"files": ["src/main.ts"], "include": ["src/**/*.d.ts"]` unconditionally.

### 13. NIT: Production style budget will fail on dashboard components (2)
The starter's `anyComponentStyle` `maximumError` is 4kb. Dashboard live view and setup components with full SCSS routinely exceed it, and the build fails (AC-1.3).
Fix: Set `anyComponentStyle` to `maximumWarning: 6kb`, `maximumError: 12kb`, and the initial bundle `maximumError` to 1.5mb to leave room for `socket.io-client`.

### 14. NIT: `engines.node` range admits Node versions Angular 21 rejects (1.1)
`>=20.19.0` includes 22.0 to 22.11, which Angular 21 does not support. `.npmrc` has `engine-strict=true`.
Fix: Use `"node": "^20.19.0 || ^22.12.0 || >=24.0.0"`.

### 15. NIT: E2E script entry counts do not add up (16.4)
Step 3 creates two entries. Step 4 needs two entries, step 5 says "with a third entry present", and step 7 says "call another entry" with none left waiting (the step 5 entries are `called`, and one will become `no_show` by itself after 30 s).
Fix: List the entries explicitly: join E1 (name only), E2 (name and phone), E3, E4, E5. Step 4 cancels E1. Step 5 calls E2 and E3 concurrently. Step 6 serves E2. Step 7 lets E3 expire to `no_show` and restores it. E4 is cancelled by the customer delete in step 9 and E5 is deleted by staff.

### 16. NIT: QR "decode check ... if feasible" is not verifiable with `qrcode` (16.4, AC-3.2)
`qrcode` only encodes. A round trip needs a decoder (`jsqr` plus `pngjs`). "If feasible" leaves the AC-3.2 claim ("encodes the `/q/:slug` URL") open.
Fix: Decide: add `jsqr` and `pngjs` as pinned api devDependencies and decode the PNG in the smoke script, or compare the SVG response to `QRCode.toString(url, {type:'svg'})` produced in the script from `${PUBLIC_WEB_URL}/q/${slug}`.

### 17. NIT: Several small validation gaps (7.1.1, 8.2, 3.2)
- Default `ticketPrefix` "first letter of `name` uppercased" can be a non-ASCII letter that fails `^[A-Z]{1,4}$`. Say: first A-Z letter after `normalize('NFKD')` and stripping non-ASCII, else `Q`.
- Phone: leading `0` (trunk prefix, e.g. `09876543210`) and `00` international prefix are common for the default `+91` market and are not defined. Say whether `0`/`00` are stripped, or that they are rejected with `PHONE_INVALID`.
- The partial unique index for `ticket_prefix` and the service/resource name uniqueness have no explicit constraint names, but the `23505` race handling maps by name. Add `UQ_queue_prefix_active_branch` and unique indexes on `(tenant_id, queue_id, lower(name)) WHERE is_active` for `service` and `resource` (`UQ_service_name_active`, `UQ_resource_name_active`).
- `resource.capacity` 1..100 is validated in the DTO but has no CHECK in 3.2.
- For `ticket_counter_reset='never'`, state what `queue_entry.business_date` holds (the real tenant date, with the counter row keyed to `1970-01-01`) and that changing the setting mid-day starts a new counter series, so the unique `(queue_id, business_date, display_number)` is the arbiter.

### 18. NIT: Hard caps are not in the requirements (7.1.1)
20 branches, 50 queues, 50 services and 100 resources are invented limits that would block a bank or government office with many counters. They are not tied to a requirement.
Fix: Either drop them, or make them env-configurable (`LIMIT_BRANCHES`, `LIMIT_QUEUES`, `LIMIT_SERVICES_PER_QUEUE`, `LIMIT_RESOURCES_PER_QUEUE`) with generous defaults (100 / 500 / 200 / 500).

### 19. NIT: Small engine and analytics edge cases (8.1, 8.2, 11)
- Capacity "no resource rows at all -> 1" counts archived rows, so a queue whose resources were all archived (delete with references sets `is_active=false`) gets capacity 0 forever. Count only non-archived rows, or add `archived_at` to `resource`.
- `restore` clears `called_at`. A `called -> skipped -> restored -> cancelled` entry then has `called_at IS NULL` and is counted as abandoned (and also as no-show if applicable). Keep `called_at` on restore and use `first_called_at`-style semantics, or define abandonment as `cancelled_at IS NOT NULL AND call_count = 0`.
- Entry endpoints know only the entry id, but the 8.2 template locks the queue first. State: read the entry's `queue_id` without a lock, lock the queue, then re-read the entry and re-check status.
- The `queue.evaluate` `lastEta` map has no eviction. Delete a queue's keys when it has no waiting entries.

### 20. NIT: Dashboard i18n scope and locale lists (D-A7, 13.7, 17)
Task decision 6 asks for English now but extensible for other Indian languages, and NFR-8 says a new language is "a JSON file and an enabled-locale entry". D-A7 leaves every dashboard template as literal English, so adding Hindi for staff touches every template, and the architecture doc (17.11) lists two places to register a locale (web `locales.ts`, API `SUPPORTED_LOCALES`).
Fix: Keep D-A7 as a recorded deviation, but add the exact backlog line "dashboard strings to keys" to section 18 with the migration rule (every new dashboard string added in this scope uses `| t` where it is a label or error), and make the web read `supportedLocales` from `GET /public/queues/:slug` and a `GET /public/locales` response so there is one source (the API env).

## Verified Assumptions
- Starter `apps/web/angular.json` uses `@angular-devkit/build-angular:browser` with `main`, `buildOptimizer`, `vendorChunk`, `namedChunks` and a karma `test` target; the exact edit list in section 2 covers each of these. Output `dist/web` becomes `dist/web/browser` under the application builder.
- Starter `src/favicon.ico` and `src/assets` do not exist (listing of `apps/web/src` confirmed), as the design states.
- `apps/api/nest-cli.json` has `deleteOutDir: true` and no `tsConfigPath`; `start:prod` is `node dist/main`. The `tsconfig.build.json` rationale holds.
- The starter `JwtAuthGuard` only wraps `AuthGuard('jwt')` and does not read `IS_PUBLIC_KEY`. `@Public()` and `IS_PUBLIC_KEY` exist. The design's change to a global guard is real.
- Starter throttler multiplies `rateLimitTtl` by 1000 (milliseconds) and defaults to 10 per 60 s. The design's `RATE_LIMIT_TTL=60` seconds and 300 default are consistent with that code.
- `ConfigModule` `envFilePath` is `['.env', '../../.env']`, so running `node dist/main.js` or the migrate scripts from `apps/api` finds the root `.env`.
- Starter Dockerfiles copy only `package*.json` and the lockfile and use `node:20-alpine`; root `package.json` has the unix `clean`, legacy `docker-compose` scripts, `engines.node >=20.0.0`, a `mongodb` keyword and package name `fullstack-starter`.
- `apps/web/nginx.conf` has the year-long `immutable` regex location, so the design's exact-match `=` locations for the service-worker files are needed and take priority.
- `apps/web/tsconfig.app.json` has no `files`/`include` (see finding 12). The starter has no `tsconfig.spec.json`, so deleting the karma target is correct.
- API `tsconfig.json` has `strictNullChecks: false` and `declaration: true`; the design's "strictNullChecks stays off" is accurate.
- Task decisions 1 to 11 are all reflected: Postgres/TypeORM migrations, shared-DB tenancy with composite FKs, web push plus console channel, `NotificationChannel` and `QueueStrategy` interfaces, FCFS with the priority extension, Postgres `job` table with `@nestjs/schedule` and `SKIP LOCKED`, name-only join, retention until deleted with anonymisation, InLine naming.

## Unverified/Wrong Assumptions
- Wrong: that root-level `scripts/*.mjs` can import `socket.io-client` and `embedded-postgres` (finding 2).
- Wrong: that the architecture test's allow-list covers all raw SQL the design needs, and that `JobQueue` is sufficient for anonymisation (finding 3).
- Wrong: that the reaper `UPDATE` cannot conflict with the pending dedupe index (finding 4).
- Wrong: that a queue with zero entries can be hard-deleted under `RESTRICT` FKs (finding 5).
- Wrong: that URL scrubbing in `LoggingInterceptor` keeps tokens out of logs, given `pino-http` and nginx access logs (finding 7).
- Wrong: that the starter `tsconfig.app.json` lists `polyfills.ts` (finding 12).
- Unverified: that TypeORM 0.3 `setLock` can issue `FOR NO KEY UPDATE`; the design avoids the question by not saying how the lock is taken (addressed by the raw SQL in finding 3).
- Unverified: Docker daemon availability (already covered by the design's fallback ladder; not a defect).
- Unverified: `embedded-postgres` behaviour on this Windows machine, and the versions `pnpm add -E` will resolve.
- Unverified: real push delivery and iOS Home Screen behaviour (the design lists these as not verifiable).
