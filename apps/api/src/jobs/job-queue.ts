import { EntityManager } from '../database/odm';
import { Job } from './job.entity';

export const JOB_QUEUE = 'JOB_QUEUE';

export interface EnqueueJob {
  tenantId: string | null;
  type: string;
  payload: Record<string, unknown>;
  runAt?: Date;
  dedupeKey?: string;
  maxAttempts?: number;
}

/**
 * Background job queue. MongoJobQueue is the only implementation; a BullMQ
 * implementation can later bind to the same token.
 */
export interface JobQueue {
  /** `manager` joins the caller's transaction so the job commits or rolls back with the business change. */
  enqueue(job: EnqueueJob, manager?: EntityManager): Promise<void>;
  claim(limit: number, workerId: string): Promise<Job[]>;
  complete(id: string): Promise<void>;
  /** null retryAt moves the job to `dead`. */
  fail(id: string, error: string, retryAt: Date | null): Promise<void>;
  cancelPendingByEntry(tenantId: string, entryId: string, manager?: EntityManager): Promise<number>;
  cancelPendingByQueue(tenantId: string, queueId: string, manager?: EntityManager): Promise<number>;
}

export const JOB_TYPES = {
  NOTIFICATION_DELIVER: 'notification.deliver',
  QUEUE_NOSHOW: 'queue.noshow',
  QUEUE_EVALUATE: 'queue.evaluate',
  MAINTENANCE_CLEANUP: 'maintenance.cleanup',
} as const;

/** Retry delay: min(5s * 2^(attempts-1), 5 min). */
export function retryDelayMs(attempts: number): number {
  return Math.min(5000 * 2 ** Math.max(attempts - 1, 0), 5 * 60 * 1000);
}
