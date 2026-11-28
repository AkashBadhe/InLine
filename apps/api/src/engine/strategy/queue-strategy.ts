import { EngineContext, EngineEntry } from '../types';

export interface QueueStrategy {
  readonly key: string;
  /** Full ordering of the waiting entries. */
  order(waiting: EngineEntry[], ctx: EngineContext): EngineEntry[];
  pickNext(waiting: EngineEntry[], ctx: EngineContext): EngineEntry | null;
}
