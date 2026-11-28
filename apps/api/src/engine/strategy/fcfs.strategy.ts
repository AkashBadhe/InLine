import { EngineContext, EngineEntry } from '../types';
import { QueueStrategy } from './queue-strategy';

/** First come, first served. With priorityEnabled, higher priority goes first, then FCFS. */
export class FcfsStrategy implements QueueStrategy {
  readonly key = 'fcfs';

  order(waiting: EngineEntry[], ctx: EngineContext): EngineEntry[] {
    const usePriority = ctx.config.priorityEnabled;
    return waiting
      .filter((e) => e.status === 'waiting')
      .slice()
      .sort((a, b) => {
        if (usePriority && a.priority !== b.priority) return b.priority - a.priority;
        const t = a.queuedAt.getTime() - b.queuedAt.getTime();
        if (t !== 0) return t;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
  }

  pickNext(waiting: EngineEntry[], ctx: EngineContext): EngineEntry | null {
    return this.order(waiting, ctx)[0] ?? null;
  }
}
