import { limitOf } from '../common/throttle-limits';

/** Limits (per tracker per 60 s) for public routes. Customers share NAT addresses, so entry routes are per token. */
export const PUBLIC_LIMITS = {
  join: limitOf(60), // per IP, more than one customer per second at one venue
  queueSummary: limitOf(120), // per IP
  vapidKey: limitOf(60), // per IP
  entry: limitOf(60), // per entry token
  entryDestructive: limitOf(10), // cancel / delete: per entry token
} as const;
