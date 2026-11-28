# Google sign-in: verification

## Commands run

| Command | Result |
|---|---|
| `pnpm --filter api build` | PASS (`nest build`, no errors; `dist/auth/google/*.js` emitted) |
| `pnpm --filter api test` | PASS: 12 suites, 147 tests (new: `google-account.service.spec`, `google-auth.guard.spec`, `google-state.service.spec`, plus a GOOGLE_*-optional case in `env.validation.spec`) |
| `pnpm --filter web build` | PASS (`ng build`; new lazy chunk `features-auth-oauth-callback-oauth-callback-component`). Warnings were already there before this change (Sass `@import` deprecation, NG8107 in admin/dashboard). |

Unit tests cover:
- Linking an existing user found by email.
- Sign-in of a user already linked by Google id.
- Rejection when the account is linked to a different Google id (`account_conflict`).
- Revoking refresh tokens when a locally-unverified account is linked.
- New tenant + owner created through `AuthService.createTenantWithOwner`, with business name "Ada's Business".
- Rejection of an unverified Google email, with no writes.
- Rejection of a disabled user, with no tokens issued.
- Unconfigured provider: `/auth/google` gives 503 `GOOGLE_NOT_CONFIGURED` "Google sign-in is not configured", and the callback redirects to `/login?error=google_not_configured`.
- Placeholder and unset env detection.
- Signed state: valid round trip, plus rejection of wrong nonce, expired, tampered and wrong-purpose states.

## NOT verified
- A real Google round trip. It needs the user's Google OAuth client credentials and a running API + web.
- The unconfigured route over HTTP against a booted app. The app needs a DB to boot, so the unit tests stand in for it.
- Migration `1700000000004-UserOAuthColumns` was written but NOT run. `test/migrations.int-spec.ts` was updated to expect 4 migrations but not run, because it needs a DB. **The user must run `pnpm db:migrate`** before using Google sign-in. Without it, user queries will fail on the new entity columns.
- `pnpm --filter api test:int` (needs a DB). It was not run.
- No browser check of the button layout.

## Cleanup note
I tried to delete the command-output folder `.agents/tasks/google-auth/out/` (build.txt, test.txt, web.txt) several times, with `rmdir /s /q` and with `del`, but the files are still there. Please delete it by hand. I could not confirm through the terminal that no node.exe/postgres.exe is left running because it returned no output. No dev server or Postgres was started.

## Decisions
- **Account linking (updated after review, user-approved):** a Google account with a verified email links to the existing user with that email. The link sets `provider_id`, `email_verified=true`, and `provider='google'` if the user was `local`. Google is rejected if the user is already linked to a different Google id. Email registration does not verify emails, so when an account with `email_verified=false` is linked, its `password_hash` is replaced with a random bcrypt hash and all its refresh tokens are revoked. A squatter who pre-registered the address can no longer log in. A genuine unverified email user becomes Google-only (no password reset exists). Accounts with `email_verified=true` keep their password. New unit test: "replaces the password hash only when linking an unverified account". Documented in `google-account.service.ts` and the README.
- **Review re-run:** `pnpm --filter api build` PASS; `pnpm --filter api test` PASS (12 suites, 148 tests). The web build was not re-run because no web files changed in this iteration.
- **Not addressed (non-blocking):** the `provider` guard for future providers (only matters once a second provider exists) and the HTTP smoke test of `/api/auth/google` (needs a DB).
- **Invite model:** none exists. `StaffService` creates users directly, so the "accept pending invite" step was skipped and noted.
- **Session hand-off:** the callback sets the same httpOnly `refreshToken` cookie as email login and redirects to `<publicWebUrl>/auth/callback` with nothing in the URL. The web page calls `POST /api/auth/refresh` and stores the session the same way `login()` does.
- **CSRF:** `state` is a 10-minute JWT holding the sha256 of a nonce kept in the httpOnly `g_oauth_nonce` cookie (SameSite=Lax, path `/api/auth/google`).
- **Redirects:** every redirect target comes from config (`publicWebUrl`). Error codes come from a fixed list.
- **GitHub:** the GitHub vars, env URLs and styles were removed. There is no GitHub button.
