import { DataSource } from '../database/odm';

/**
 * The sole home of cross-tenant queries. Each one only reads ids/tenant ids (to enqueue jobs)
 * or deletes data that holds no personal information.
 */
export interface QueueRef {
  tenantId: string;
  queueId: string;
}
export interface OverdueCalled {
  id: string;
  tenantId: string;
  queueId: string;
  callCount: number;
}

/** Active queues with a minutes-based "approaching" threshold that have someone waiting. */
export async function queuesNeedingTimedEvaluation(ds: DataSource): Promise<QueueRef[]> {
  const queues = await ds
    .collection('queue')
    .find({ isActive: true, approachingThresholdMinutes: { $ne: null } }, { projection: { _id: 1, tenantId: 1 } })
    .toArray();
  if (!queues.length) return [];
  const withWaiting = await ds
    .collection('queue_entry')
    .distinct('queueId', { queueId: { $in: queues.map((q) => q._id) }, status: 'waiting' });
  const waiting = new Set(withWaiting.map(String));
  return queues.filter((q) => waiting.has(String(q._id))).map((q) => ({ tenantId: q.tenantId, queueId: String(q._id) }));
}

/** `called` entries whose deadline passed more than a minute ago (the safety net behind queue.noshow). */
export async function overdueCalledEntries(ds: DataSource): Promise<OverdueCalled[]> {
  const rows = await ds
    .collection('queue_entry')
    .find(
      { status: 'called', noShowDeadlineAt: { $lt: new Date(Date.now() - 60_000) } },
      { projection: { _id: 1, tenantId: 1, queueId: 1, callCount: 1 } },
    )
    .toArray();
  return rows.map((r) => ({ id: String(r._id), tenantId: r.tenantId, queueId: r.queueId, callCount: r.callCount }));
}

export async function purgeOldDoneJobs(ds: DataSource): Promise<number> {
  const res = await ds
    .collection('job')
    .deleteMany({ status: 'done', completedAt: { $lt: new Date(Date.now() - 7 * 86_400_000) } });
  return res.deletedCount;
}

export async function purgeExpiredRefreshTokens(ds: DataSource): Promise<number> {
  const res = await ds.collection('refresh_token').deleteMany({ expiresAt: { $lt: new Date(Date.now() - 7 * 86_400_000) } });
  return res.deletedCount;
}
