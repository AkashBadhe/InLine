import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { EnqueueJob, JobQueue } from './job-queue';
import { Job } from './job.entity';

const mapRow = (r: any): Job =>
  ({
    id: r.id,
    tenantId: r.tenant_id,
    type: r.type,
    payload: r.payload,
    status: r.status,
    runAt: r.run_at,
    attempts: r.attempts,
    maxAttempts: r.max_attempts,
    lockedAt: r.locked_at,
    lockedBy: r.locked_by,
    lastError: r.last_error,
    dedupeKey: r.dedupe_key,
    completedAt: r.completed_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }) as Job;

/**
 * The only JobQueue implementation. All job SQL lives here.
 * Claim and reap statements are cross-tenant by design (waived in the architecture test);
 * the cancel helpers always carry tenant_id.
 */
@Injectable()
export class PostgresJobQueue implements JobQueue {
  constructor(private readonly ds: DataSource) {}

  private mgr(manager?: EntityManager): EntityManager {
    return manager ?? this.ds.manager;
  }

  async enqueue(job: EnqueueJob, manager?: EntityManager): Promise<void> {
    // cleanup:* keys also have the wider unique index, so any unique violation is "already scheduled"
    const conflict = job.dedupeKey?.startsWith('cleanup:')
      ? 'ON CONFLICT DO NOTHING'
      : `ON CONFLICT (dedupe_key) WHERE status = 'pending' AND dedupe_key IS NOT NULL DO NOTHING`;
    await this.mgr(manager).query(
      `INSERT INTO job (tenant_id, type, payload, run_at, dedupe_key, max_attempts, status)
       VALUES ($1, $2, $3::jsonb, COALESCE($4, now()), $5, COALESCE($6, 5), 'pending')
       ${conflict}`,
      [
        job.tenantId,
        job.type,
        JSON.stringify(job.payload ?? {}),
        job.runAt ?? null,
        job.dedupeKey ?? null,
        job.maxAttempts ?? null,
      ],
    );
  }

  async claim(limit: number, workerId: string): Promise<Job[]> {
    // TypeORM returns [rows, affectedCount] for UPDATE/DELETE
    const [rows] = await this.ds.query(
      `UPDATE job SET status = 'running', locked_at = now(), locked_by = $1, attempts = attempts + 1, updated_at = now()
        WHERE id IN (SELECT id FROM job WHERE status = 'pending' AND run_at <= now()
                     ORDER BY run_at LIMIT $2 FOR UPDATE SKIP LOCKED)
        RETURNING *`,
      [workerId, limit],
    );
    // UPDATE ... RETURNING has no ordering guarantee
    return rows.map(mapRow).sort((a: Job, b: Job) => a.runAt.getTime() - b.runAt.getTime());
  }

  async complete(id: string): Promise<void> {
    await this.ds.query(
      `UPDATE job SET status = 'done', completed_at = now(), locked_at = NULL, locked_by = NULL, updated_at = now() WHERE id = $1`,
      [id],
    );
  }

  async fail(id: string, error: string, retryAt: Date | null): Promise<void> {
    const msg = (error ?? '').slice(0, 500);
    if (retryAt === null) {
      await this.ds.query(
        `UPDATE job SET status = 'dead', last_error = $2, locked_at = NULL, locked_by = NULL, updated_at = now() WHERE id = $1`,
        [id, msg],
      );
      return;
    }
    try {
      await this.ds.query(
        `UPDATE job SET status = 'pending', run_at = $3, last_error = $2, locked_at = NULL, locked_by = NULL, updated_at = now() WHERE id = $1`,
        [id, msg, retryAt],
      );
    } catch (err: any) {
      // a newer pending job with the same dedupe key exists: it will do the same work
      if ((err?.code ?? err?.driverError?.code) !== '23505') throw err;
      await this.ds.query(
        `UPDATE job SET status = 'done', completed_at = now(), last_error = $2, locked_at = NULL, locked_by = NULL, updated_at = now() WHERE id = $1`,
        [id, msg],
      );
    }
  }

  /**
   * Crash recovery (handlers are idempotent). One transaction, three statements:
   * (1) out of attempts -> dead, (2) retire stale rows that have a pending twin
   * (resetting them would violate UQ_job_dedupe_pending), (3) reset the rest to pending.
   */
  async reap(staleAfterMinutes = 5): Promise<{ dead: number; retired: number; reset: number }> {
    const interval = `${Math.max(Math.floor(staleAfterMinutes * 60), 1)} seconds`;
    return this.ds.transaction(async (m) => {
      const dead = await m.query(
        `UPDATE job SET status = 'dead', last_error = COALESCE(last_error, 'abandoned'), locked_at = NULL, locked_by = NULL, updated_at = now()
          WHERE status = 'running' AND locked_at < now() - $1::interval AND attempts >= max_attempts RETURNING id`,
        [interval],
      );
      const retired = await m.query(
        `UPDATE job j SET status = 'done', completed_at = now(), updated_at = now()
          WHERE j.status = 'running' AND j.locked_at < now() - $1::interval AND j.dedupe_key IS NOT NULL
            AND EXISTS (SELECT 1 FROM job p WHERE p.dedupe_key = j.dedupe_key AND p.status = 'pending')
          RETURNING j.id`,
        [interval],
      );
      const reset = await m.query(
        `UPDATE job SET status = 'pending', locked_at = NULL, locked_by = NULL, updated_at = now()
          WHERE status = 'running' AND locked_at < now() - $1::interval RETURNING id`,
        [interval],
      );
      return { dead: dead[1] ?? dead.length, retired: retired[1] ?? retired.length, reset: reset[1] ?? reset.length };
    });
  }

  async cancelPendingByEntry(tenantId: string, entryId: string, manager?: EntityManager): Promise<number> {
    const res = await this.mgr(manager).query(
      `DELETE FROM job WHERE tenant_id = $1 AND status = 'pending' AND payload->>'entryId' = $2`,
      [tenantId, entryId],
    );
    return Array.isArray(res) ? (res[1] ?? 0) : 0;
  }

  async cancelPendingByQueue(tenantId: string, queueId: string, manager?: EntityManager): Promise<number> {
    const res = await this.mgr(manager).query(
      `DELETE FROM job WHERE tenant_id = $1 AND status = 'pending' AND payload->>'queueId' = $2`,
      [tenantId, queueId],
    );
    return Array.isArray(res) ? (res[1] ?? 0) : 0;
  }
}
