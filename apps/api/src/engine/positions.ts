import { EngineContext, EngineEntry } from './types';
import { QueueStrategy } from './strategy/queue-strategy';

/** 1-based positions over `waiting` entries only. Derived, never stored. */
export function computePositions(
  strategy: QueueStrategy,
  entries: EngineEntry[],
  ctx: EngineContext,
): Map<string, number> {
  const ordered = strategy.order(
    entries.filter((e) => e.status === 'waiting'),
    ctx,
  );
  const out = new Map<string, number>();
  ordered.forEach((e, i) => out.set(e.id, i + 1));
  return out;
}
