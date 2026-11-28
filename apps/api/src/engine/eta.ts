import { EngineContext, EngineEntry, WaitEstimate } from './types';
import { QueueStrategy } from './strategy/queue-strategy';

const MS_PER_MIN = 60_000;

/** Base duration blended with observed data (needs >= 5 samples; weight capped at 0.5). */
export function entryDuration(entry: Pick<EngineEntry, 'serviceId'>, ctx: EngineContext): number {
  const svc = entry.serviceId ? ctx.services.get(entry.serviceId) : undefined;
  const base = svc?.durationMinutes ?? ctx.config.defaultServiceMinutes;
  const stat = (entry.serviceId && ctx.observed.get(entry.serviceId)) || ctx.observed.get('*');
  if (stat && stat.sampleCount >= 5) {
    const w = Math.min(stat.sampleCount, 20) / 40;
    return base * (1 - w) + stat.avgMinutes * w;
  }
  return base;
}

/**
 * List scheduling over servers. `entries` holds the queue's active entries
 * (waiting, called, serving). Returns an estimate for every waiting entry.
 * Capacity 0 gives null ETAs (unknown).
 */
export function estimateWaits(
  strategy: QueueStrategy,
  entries: EngineEntry[],
  ctx: EngineContext,
): Map<string, WaitEstimate> {
  const out = new Map<string, WaitEstimate>();
  const ordered = strategy.order(entries.filter((e) => e.status === 'waiting'), ctx);
  const capacity = ctx.servingCapacity;

  if (capacity <= 0) {
    ordered.forEach((e, i) => out.set(e.id, { position: i + 1, etaMinutes: null, estimatedStartAt: null }));
    return out;
  }

  const nowMs = ctx.now.getTime();
  const remaining: number[] = [];
  for (const e of entries) {
    if (e.status === 'serving') {
      const started = e.startedAt ? e.startedAt.getTime() : nowMs;
      const elapsed = (nowMs - started) / MS_PER_MIN;
      remaining.push(Math.max(0, entryDuration(e, ctx) - elapsed));
    } else if (e.status === 'called') {
      remaining.push(entryDuration(e, ctx));
    }
  }
  remaining.sort((a, b) => a - b);
  const free: number[] = new Array(capacity).fill(0);
  for (let i = 0; i < Math.min(capacity, remaining.length); i++) free[i] = remaining[i];

  ordered.forEach((e, i) => {
    let idx = 0;
    for (let s = 1; s < free.length; s++) if (free[s] < free[idx]) idx = s;
    const t = free[idx];
    out.set(e.id, {
      position: i + 1,
      etaMinutes: Math.max(0, Math.ceil(t - 1e-9)),
      estimatedStartAt: new Date(nowMs + t * MS_PER_MIN),
    });
    free[idx] = t + entryDuration(e, ctx);
  });
  return out;
}
