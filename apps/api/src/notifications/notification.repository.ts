import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DataSource, EntityManager } from '../database/odm';

/** Idempotent notification insert (tenantId in every filter). */
@Injectable()
export class NotificationRepository {
  constructor(private readonly ds: DataSource) {}

  /**
   * Insert-if-absent on (entryId, type, channel, sequence), the UQ_notification_idempotency key.
   * Uses an upsert rather than catching a duplicate-key error, because inside a MongoDB
   * transaction any write error aborts the whole transaction.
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
    const now = new Date();
    const id = randomUUID();
    const res = await m.collection('notification').updateOne(
      { tenantId, entryId, type, channel, sequence },
      {
        $setOnInsert: {
          _id: id as any,
          tenantId,
          entryId,
          type,
          channel,
          sequence,
          status: 'pending',
          attempts: 0,
          lastError: null,
          sentAt: null,
          createdAt: now,
          updatedAt: now,
        },
      },
      { ...m.opts, upsert: true },
    );
    return res.upsertedCount ? id : null;
  }
}
