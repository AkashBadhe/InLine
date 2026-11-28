import { UnknownStrategyError } from '../types';
import { FcfsStrategy } from './fcfs.strategy';
import { QueueStrategy } from './queue-strategy';

/** Maps `queue.strategy_key` to a strategy. A new strategy is one class + one registration. */
export class StrategyRegistry {
  private readonly strategies = new Map<string, QueueStrategy>();

  constructor(strategies: QueueStrategy[] = [new FcfsStrategy()]) {
    for (const s of strategies) this.strategies.set(s.key, s);
  }

  register(strategy: QueueStrategy): void {
    this.strategies.set(strategy.key, strategy);
  }

  has(key: string): boolean {
    return this.strategies.has(key);
  }

  keys(): string[] {
    return [...this.strategies.keys()];
  }

  get(key: string): QueueStrategy {
    const s = this.strategies.get(key);
    if (!s) throw new UnknownStrategyError(key);
    return s;
  }
}
