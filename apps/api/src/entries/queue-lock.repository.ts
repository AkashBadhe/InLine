import { EntityManager } from 'typeorm';
import { Injectable } from '@nestjs/common';
import { notFound } from '../common/error-codes';

/**
 * The only raw SQL of the join/transition flow. Every statement carries tenant_id.
 */
@Injectable()
export class QueueLockRepository {
  /** Serialises all mutations of one queue. */
  async lockQueue(manager: EntityManager, tenantId: string, queueId: string): Promise<void> {
    const rows = await manager.query(
      'SELECT id FROM queue WHERE tenant_id = $1 AND id = $2 FOR NO KEY UPDATE',
      [tenantId, queueId],
    );
    if (!rows.length) throw notFound();
  }

  /** Allocates the next ticket number of (queue, counterKey). */
  async nextTicketNumber(
    manager: EntityManager,
    tenantId: string,
    queueId: string,
    counterDate: string,
  ): Promise<number> {
    const rows = await manager.query(
      `INSERT INTO queue_ticket_counter (tenant_id, queue_id, business_date, last_value)
       VALUES ($1, $2, $3, 1)
       ON CONFLICT (queue_id, business_date)
       DO UPDATE SET last_value = queue_ticket_counter.last_value + 1
       RETURNING last_value`,
      [tenantId, queueId, counterDate],
    );
    return rows[0].last_value as number;
  }

  async deleteCounters(manager: EntityManager, tenantId: string, queueId: string): Promise<void> {
    await manager.query('DELETE FROM queue_ticket_counter WHERE tenant_id = $1 AND queue_id = $2', [
      tenantId,
      queueId,
    ]);
  }
}
