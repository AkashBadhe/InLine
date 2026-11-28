# InLine

Multi-tenant digital queue management. Businesses (restaurants, salons, clinics, ...) run live queues from a web dashboard; customers join by QR code or link, with a name only or a phone number, and follow their turn live on their phone. No app install.

| Part | Stack |
|---|---|
| API (`apps/api`) | NestJS 10, MongoDB (official driver, small in-house mapper in `src/database/odm.ts`), Socket.IO, Web Push |
| Web (`apps/web`) | Angular 21: business dashboard (`/dashboard`) and public customer pages (`/q/:slug`, `/t/:token`) |
| Database | MongoDB replica set: local Docker for development, MongoDB Atlas (free M0) in Azure |
| Hosting | Azure App Service (API) + Static Web Apps (web), see [`infra/terraform`](infra/terraform/README.md) |

## Run locally (Windows)

Prerequisites: Node 20+, pnpm 9+ (`npm i -g pnpm`), Docker Desktop.

```cmd
pnpm install
copy .env.example .env
```

Edit `.env` and set real secrets (the API refuses to start without them):

```cmd
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"   & rem JWT_SECRET
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"   & rem JWT_REFRESH_SECRET (different)
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"      & rem ENTRY_TOKEN_ENC_KEY
```

Start MongoDB, then the API and the web app in two terminals (both reload on save):

```cmd
pnpm db:up          & rem MongoDB 8 single-node replica set on localhost:27017
pnpm dev:api        & rem http://localhost:3000/api   (Swagger: /api/docs)
pnpm dev:web        & rem http://localhost:4200
```

`MONGODB_URI=mongodb://localhost:27017/?directConnection=true` (the `.env.example` default) points at the Docker MongoDB. There are no migrations: the API creates its collections and indexes on startup (`apps/api/src/database/indexes.ts`).

Full production-like stack in Docker instead: `docker compose up --build` (web on :4200, API on :3000).

### Use MongoDB Atlas instead of Docker

Set `MONGODB_URI` in `.env` to the Atlas string (Atlas > cluster > Connect > Drivers, `mongodb+srv://...`) and allow your IP in Atlas > Network Access. Atlas M0 is a replica set, so transactions work.

## Tests

```cmd
pnpm --filter api test                 & rem unit tests
pnpm --filter api build
pnpm --filter web build:prod
```

Integration tests need the local Docker MongoDB (each run creates and drops an `inline_test_*` database, and refuses remote hosts):

```cmd
set TEST_MONGODB_URI=mongodb://localhost:27017/?directConnection=true
pnpm --filter api test:int
```

## Google sign-in (optional)

1. Google Cloud Console > APIs & Services: configure the OAuth consent screen (scopes `openid`, `email`, `profile`).
2. Credentials > Create credentials > OAuth client ID > Web application. Authorized redirect URI: `http://localhost:3000/api/auth/google/callback` (must equal `GOOGLE_CALLBACK_URL`).
3. Put `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL` in `.env`, restart the API.

Behaviour: only verified Google emails are accepted. An existing account with the same email is linked; if that account's email was never verified, its password is replaced and its sessions revoked (it may have been registered by someone else). A new email creates a new business with the user as owner. Without the variables, the button answers "Google sign-in is not configured".

## Web Push (optional)

`pnpm vapid:generate` prints `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` for `.env`. Without them, customers still get live in-page alerts (vibration, sound, title flash) while the status page is open. Push needs HTTPS; on iPhone it also needs the page added to the Home Screen (iOS 16.4+).

## Deploy to Azure

See [`infra/terraform/README.md`](infra/terraform/README.md): Terraform reuses the existing resource group and App Service plan, creates the API web app and a free Static Web App, and takes the Atlas connection string as a secret. GitHub Actions in `.github/workflows` build and deploy on push.

## Layout

```
apps/api/src
  auth, tenant, user, branch      accounts, businesses, staff, branches (tenant-scoped)
  queue, entries, engine          queue config, joins/transitions, pure queue engine (FCFS strategy, ETA)
  realtime                        Socket.IO gateway (/ws): staff board + customer status updates
  notifications, jobs             notification channels (web push, console) + MongoDB-backed job queue
  analytics, public               reports; public join/status endpoints
  database                        MongoDB mapper (odm.ts), connection module, indexes
apps/web/src/app
  features/console                dashboard: queues, live board, settings
  features/customer               join and live status pages
  i18n                            customer-facing strings (English; add a file per language)
infra/terraform                   Azure deployment
```
