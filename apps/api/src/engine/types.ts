/** Pure engine types: no framework imports in this directory. */

export type EngineStatus = 'waiting' | 'called' | 'serving' | 'served' | 'cancelled' | 'skipped' | 'no_show';

export interface EngineEntry {
  id: string;
  status: EngineStatus;
  priority: number;
  queuedAt: Date;
  joinedAt: Date;
  serviceId: string | null;
  calledAt: Date | null;
  startedAt: Date | null;
  callCount: number;
  noShowDeadlineAt?: Date | null;
}

export interface EngineConfig {
  priorityEnabled: boolean;
  defaultServiceMinutes: number;
  noShowGraceSeconds: number;
}

export interface EngineService {
  id: string;
  durationMinutes: number | null;
}

/** Observed average service minutes, keyed by serviceId or '*' in the context map. */
export interface ObservedStat {
  avgMinutes: number;
  sampleCount: number;
}

export interface EngineContext {
  now: Date;
  config: EngineConfig;
  services: Map<string, EngineService>;
  /** Non-archived active resources; 1 when no resource rows exist; 0 when all are on break. */
  servingCapacity: number;
  observed: Map<string, ObservedStat>;
}

export type EngineAction = 'call' | 'cancel' | 'recall' | 'start' | 'complete' | 'skip' | 'noShow' | 'restore';

export interface TransitionPatch {
  calledAt?: Date;
  callCount?: number;
  noShowDeadlineAt?: Date | null;
  cancelledAt?: Date;
  startedAt?: Date | null;
  completedAt?: Date;
  skippedAt?: Date;
  noShowAt?: Date;
  queuedAt?: Date;
  resourceId?: null;
}

export interface TransitionResult {
  status: EngineStatus;
  patch: TransitionPatch;
}

export interface WaitEstimate {
  position: number;
  etaMinutes: number | null;
  estimatedStartAt: Date | null;
}

export class IllegalTransitionError extends Error {
  constructor(
    public readonly from: EngineStatus,
    public readonly action: EngineAction | string,
  ) {
    super(`Illegal transition: ${from} -> ${action}`);
    this.name = 'IllegalTransitionError';
  }
}

export class UnknownStrategyError extends Error {
  constructor(public readonly key: string) {
    super(`Unknown queue strategy: ${key}`);
    this.name = 'UnknownStrategyError';
  }
}
