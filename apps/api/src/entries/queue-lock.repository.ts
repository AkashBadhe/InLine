import { Injectable } from '@nestjs/common';
import { EntityManager } from '../database/odm';
import { notFound } from '../common/error-codes';

/**
 * Low-level writes of the join/transition flow. Every filter carries tenantId.
 */
@Injectable()
export class QueueLockRepository {
  /**
   * Serialises all mutations of one queue: writing to the queue document inside the transaction
   * makes concurrent transactions on the same queue conflict, and the loser is retried
   * (the MongoDB equivalent of SELECT ... FOR NO KEY UPDATE).
   */
  async lockQueue(manager: EntityManager, tenantId: string, queueId: string): Promise<void> {
    const res = await manager
      .collection('queue')
      .updateOne({ _id: queueId as any, tenantId }, { $inc: { __lock: 1 } }, manager.opts);
    if (!res.matchedCount) throw notFound();
  }

  /** Allocates the next ticket number of (queue, counterDate). */
  async nextTicketNumber(manager: EntityManager, tenantId: string, queueId: string, counterDate: string): Promise<number> {
    const doc = await manager.collection('queue_ticket_counter').findOneAndUpdate(
      { _id: `${queueId}|${counterDate}` as any, tenantId },
      { $inc: { lastValue: 1 }, $setOnInsert: { tenantId, queueId, businessDate: counterDate } },
      { ...manager.opts, upsert: true, returnDocument: 'after' },
    );
    return doc!.lastValue as number;
  }

  async deleteCounters(manager: EntityManager, tenantId: string, queueId: string): Promise<void> {
    await manager.collection('queue_ticket_counter').deleteMany({ tenantId, queueId }, manager.opts);
  }
}
