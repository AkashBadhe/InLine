export type RefreshDecision = 'ok' | 'expired' | 'grace' | 'reuse';

/**
 * Pure decision for a presented refresh token row.
 * - revoked within the grace window: benign race (two tabs) -> 'grace' (family kept, cookie kept)
 * - revoked older than the window: theft -> 'reuse' (family revoked)
 */
export function decideRefresh(
  row: { revokedAt: Date | null; expiresAt: Date },
  now: Date,
  graceSeconds: number,
): RefreshDecision {
  if (row.revokedAt) {
    return now.getTime() - row.revokedAt.getTime() <= graceSeconds * 1000 ? 'grace' : 'reuse';
  }
  if (row.expiresAt.getTime() <= now.getTime()) return 'expired';
  return 'ok';
}

/** Client retry schedule after a grace-window 401: 300 ms, then 1 s. */
export const REFRESH_RETRY_DELAYS_MS = [300, 1000] as const;
