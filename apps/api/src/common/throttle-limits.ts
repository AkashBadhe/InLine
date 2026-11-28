/**
 * Route limits are resolved per request (throttler "resolvable" values) so tests can
 * relax them with THROTTLE_RELAX=true without changing production behaviour.
 */
export const relaxed = (): boolean => process.env.THROTTLE_RELAX === 'true';

export const limitOf = (limit: number, ttlMs = 60_000) => ({
  default: {
    limit: () => (relaxed() ? 1_000_000 : limit),
    ttl: () => ttlMs,
  },
});
