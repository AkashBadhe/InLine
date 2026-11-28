import { DataSource } from 'typeorm';

/**
 * The sole home of cross-tenant SQL. Every statement only selects ids/tenant ids
 * (to enqueue jobs) or deletes data that holds no personal information.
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

export async function queuesNeedingTimedEvaluation(ds: DataSource): Promise<QueueRef[]> {
  const rows = await ds.query(
    `SELECT q.tenant_id, q.id FROM queue q
      WHERE q.is_active AND q.approaching_threshold_minutes IS NOT NULL
        AND EXISTS (SELECT 1 FROM queue_entry e WHERE e.queue_id = q.id AND e.tenant_id = q.tenant_id AND e.status = 'waiting')`,
  );
  return rows.map((r: any) => ({ tenantId: r.tenant_id, queueId: r.id }));
}

/** `called` entries whose deadline passed more than a minute ago (the safety net behind queue.noshow). */
export async function overdueCalledEntries(ds: DataSource): Promise<OverdueCalled[]> {
  const rows = await ds.query(
    `SELECT id, tenant_id, queue_id, call_count FROM queue_entry
      WHERE status = 'called' AND no_show_deadline_at < now() - interval '1 minute'`,
  );
  return rows.map((r: any) => ({ id: r.id, tenantId: r.tenant_id, queueId: r.queue_id, callCount: r.call_count }));
}

export async function purgeOldDoneJobs(ds: DataSource): Promise<number> {
  const res = await ds.query(`DELETE FROM job WHERE status = 'done' AND completed_at < now() - interval '7 days'`);
  return res[1] ?? 0;
}

export async function purgeExpiredRefreshTokens(ds: DataSource): Promise<number> {
  const res = await ds.query(`DELETE FROM refresh_token WHERE expires_at < now() - interval '7 days'`);
  return res[1] ?? 0;
}
