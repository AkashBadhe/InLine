import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

/** Raw SQL for the idempotent notification insert (tenant_id in every statement). */
@Injectable()
export class NotificationRepository {
  constructor(private readonly ds: DataSource) {}

  /**
   * INSERT ... ON CONFLICT (entry_id, type, channel, sequence) DO NOTHING.
   * Returns the new id, or null when the notification already existed ("already handled").
   */
  async insertIfAbsent(
    tenantId: string,
    entryId: string,
    type: string,
    channel: string,
    sequence: number,
    manager?: EntityManager,
  ): Promise<string | null> {
    const m = manager ?? this.ds.manager;
    const rows = await m.query(
      `INSERT INTO notification (tenant_id, entry_id, type, channel, sequence, status)
       VALUES ($1, $2, $3, $4, $5, 'pending')
       ON CONFLICT (entry_id, type, channel, sequence) DO NOTHING
       RETURNING id`,
      [tenantId, entryId, type, channel, sequence],
    );
    return rows.length ? (rows[0].id as string) : null;
  }
}
