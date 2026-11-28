export interface GoogleProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  givenName: string;
}

/** Safe, user-facing error codes used in `/login?error=<code>`. */
export type GoogleErrorCode =
  | 'google_not_configured'
  | 'google_denied'
  | 'invalid_state'
  | 'email_not_verified'
  | 'account_disabled'
  | 'account_conflict'
  | 'oauth_failed';

export class GoogleSignInError extends Error {
  constructor(public readonly code: GoogleErrorCode) {
    super(code);
  }
}
