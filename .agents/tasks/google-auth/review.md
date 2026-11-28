# Google sign-in via passport-google-oauth20

Adds `GET /api/auth/google` and `/google/callback`. The flow uses a signed, nonce-bound state, links or creates users, and issues the normal refresh cookie. The web app gets Google buttons on login and register, an `/auth/callback` route, and `?error=` handling on login. This review relied on the verification evidence and did not re-run builds or tests. The shell returned no output, so `git status` and `git diff` could not be used and the files were read directly.

Watch for: (1) the user must run `pnpm db:migrate` (confirmed, not run); (2) linking an unverified local account replaces its password hash, so a real email user becomes Google-only (confirmed, documented trade-off); (3) the callback doesn't re-check state after Google errors in the strategy, which is fine (see below); (4) there was no live Google round trip or HTTP smoke test of the 503 path (confirmed).

**Verdict**: APPROVED

## High-level view

CSRF protection is stateless. `state` is a 10-minute HS256 JWT carrying the sha256 of a nonce held in an httpOnly, SameSite=Lax cookie scoped to `/api/auth/google`. The callback requires both to match, and it clears the cookie.

Account linking only happens for a verified Google email. For a locally-unverified account, linking revokes all of its refresh tokens and swaps the password for a random hash. This closes the pre-registration squatter case.

Session hand-off sets the same httpOnly refresh cookie as email login and redirects to `<publicWebUrl>/auth/callback` with nothing in the URL. The page then calls refresh. All redirect targets come from config, and error codes come from a fixed set, so there is no open redirect and no detail leakage.

When Google is unconfigured, `/auth/google` returns 503 `GOOGLE_NOT_CONFIGURED`, and the callback redirects to `/login?error=google_not_configured`. The strategy is always registered with placeholder values so the app boots, and env validation treats the Google vars as optional.

<details>
<summary>Issues (3)</summary>

1. **Migration not run** (confirmed) — the user must run `pnpm db:migrate`, or user queries fail on the new columns. `test/migrations.int-spec.ts` and `test:int` were also not run.
2. **No end-to-end evidence** (confirmed, non-blocking) — there was no real Google round trip and no HTTP check of the 503 path. Do one manual smoke test after configuring credentials.
3. **Leftover output folder** (confirmed, non-blocking) — delete `.agents/tasks/google-auth/out/` by hand.

</details>

<details>
<summary>Details</summary>

## State and nonce validation

`GoogleStateService.verify` pins the algorithm to HS256 and checks the purpose claim and the nonce hash. It returns false for any failure, so a missing cookie, tampered state, expiry, or a state minted for another purpose (a login JWT signed with the same secret) all fail. The purpose claim matters because the JWT secret is shared. A guard error during token exchange is swallowed into `req.user = null`, so the controller redirects with the generic `oauth_failed` code. Nothing from Google's error is echoed.

## Linking and disabled users

The disabled check happens before any write, and `account_conflict` is raised if the stored provider id differs. A race between two first-time sign-ups is handled by catching `EMAIL_TAKEN` and re-resolving. New tenants go through `AuthService.createTenantWithOwner`, the same path as email registration. The unit tests cover linking, conflict, unverified takeover mitigation, and disabled users. They do not hit the network.

## Frontend

Both login and register call `loginWithOAuth('google')`. There is no GitHub reference anywhere in the web source. Login maps `?error=` codes through a fixed table and shows a generic message for unknown values, so raw query text is never rendered.

</details>

<details>
<summary>Files</summary>

API: `auth/google/*` (strategy, guard, state service, account service, types, specs), `auth.controller.ts`, auth module and config/env validation, migration `1700000000004-UserOAuthColumns`, `user.entity.ts`. Web: login, register, `oauth-callback` component, `app.routes.ts`, environments, `auth.service.ts`. Docs: `.env.example` and `README.md` (placeholders only).

</details>
