import { Injectable } from '@nestjs/common';
import { Document } from 'mongodb';
import { DataSource, EntityManager, Repository, isDuplicateKey, uuidv7 } from '../database/odm';
import { EnqueueJob, JobQueue } from './job-queue';
import { Job } from './job.entity';

const isCleanupKey = (k: string | null | undefined): boolean => !!k && k.startsWith('cleanup:');

/**
 * The JobQueue implementation on MongoDB. All job persistence lives here.
 *
 * Dedupe (index UQ_job_dedupe on `dedupeActive`):
 *  - ordinary keys are unique among *pending* jobs: dedupeActive = dedupeKey only while pending;
 *  - `cleanup:*` keys are unique among pending, running and done jobs: dedupeActive stays set until dead.
 *
 * claim() takes one job at a time with findOneAndUpdate, which is atomic per document, so two
 * workers never get the same job (the MongoDB equivalent of FOR UPDATE SKIP LOCKED).
 * Claim and reap are cross-tenant by design; the cancel helpers always carry tenantId.
 */
@Injectable()
export class MongoJobQueue implements JobQueue {
  private readonly jobs: Repository<Job>;

  constructor(private readonly ds: DataSource) {
    this.jobs = ds.getRepository(Job);
  }

  private get col() {
    return this.jobs.collection;
  }

  private opts(manager?: EntityManager) {
    return manager?.opts ?? {};
  }

  async enqueue(job: EnqueueJob, manager?: EntityManager): Promise<void> {
    // only system maintenance jobs may be tenant-less (was CHECK constraint CHK_job_tenant)
    if (!job.tenantId && !job.type.startsWith('maintenance.')) {
      throw new Error(`Job ${job.type} requires a tenantId`);
    }
    const now = new Date();
    const doc: Document = {
      _id: uuidv7(),
      tenantId: job.tenantId ?? null,
      type: job.type,
      payload: job.payload ?? {},
      status: 'pending',
      runAt: job.runAt ?? now,
      attempts: 0,
      maxAttempts: job.maxAttempts ?? 5,
      lockedAt: null,
      lockedBy: null,
      lastError: null,
      dedupeKey: job.dedupeKey ?? null,
      dedupeActive: job.dedupeKey ?? null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    if (!job.dedupeKey) {
      await this.col.insertOne(doc, this.opts(manager));
      return;
    }
    // "already scheduled" = a job holding the same dedupe key exists. Checked first, because a
    // duplicate-key error inside a transaction would abort the caller's whole transaction.
    const exists = await this.col.findOne({ dedupeActive: job.dedupeKey }, { ...this.opts(manager), projection: { _id: 1 } });
    if (exists) return;
    try {
      await this.col.insertOne(doc, this.opts(manager));
    } catch (err) {
      if (!isDuplicateKey(err)) throw err;
      if (manager?.session) throw err; // let the transaction retry; the next attempt sees the twin
    }
  }

  async claim(limit: number, workerId: string): Promise<Job[]> {
    const out: Job[] = [];
    for (let n = 0; n < limit; n++) {
      const now = new Date();
      const doc = await this.col.findOneAndUpdate(
        { status: 'pending', runAt: { $lte: now } },
        [
          {
            $set: {
              status: 'running',
              lockedAt: now,
              lockedBy: workerId,
              attempts: { $add: ['$attempts', 1] },
              updatedAt: now,
              // ordinary keys stop blocking new pending twins once running; cleanup keys keep blocking
              dedupeActive: {
                $cond: [{ $eq: [{ $substrCP: [{ $ifNull: ['$dedupeKey', ''] }, 0, 8] }, 'cleanup:'] }, '$dedupeKey', null],
              },
            },
          },
        ],
        { sort: { runAt: 1 }, returnDocument: 'after' },
      );
      if (!doc) break;
      out.push(this.jobs.hydrate(doc) as Job);
    }
    return out;
  }

  async complete(id: string): Promise<void> {
    const now = new Date();
    await this.col.updateOne(
      { _id: id as any },
      { $set: { status: 'done', completedAt: now, lockedAt: null, lockedBy: null, updatedAt: now } },
    );
  }

  async fail(id: string, error: string, retryAt: Date | null): Promise<void> {
    const msg = (error ?? '').slice(0, 500);
    const now = new Date();
    if (retryAt === null) {
      await this.col.updateOne(
        { _id: id as any },
        { $set: { status: 'dead', lastError: msg, lockedAt: null, lockedBy: null, dedupeActive: null, updatedAt: now } },
      );
      return;
    }
    const job = await this.col.findOne({ _id: id as any }, { projection: { dedupeKey: 1 } });
    try {
      await this.col.updateOne(
        { _id: id as any },
        {
          $set: {
            status: 'pending',
            runAt: retryAt,
            lastError: msg,
            lockedAt: null,
            lockedBy: null,
            dedupeActive: job?.dedupeKey ?? null,
            updatedAt: now,
          },
        },
      );
    } catch (err) {
      // a newer pending job with the same dedupe key exists: it will do the same work
      if (!isDuplicateKey(err)) throw err;
      await this.markDone(id, msg);
    }
  }

  private async markDone(id: string, lastError?: string): Promise<void> {
    const now = new Date();
    const $set: Document = { status: 'done', completedAt: now, lockedAt: null, lockedBy: null, updatedAt: now };
    if (lastError !== undefined) $set.lastError = lastError;
    await this.col.updateOne({ _id: id as any }, { $set });
  }

  /**
   * Crash recovery (handlers are idempotent) for jobs left `running` longer than staleAfterMinutes:
   * (1) out of attempts -> dead, (2) a pending twin exists -> done, (3) otherwise back to pending.
   */
  async reap(staleAfterMinutes = 5): Promise<{ dead: number; retired: number; reset: number }> {
    const cutoff = new Date(Date.now() - Math.max(Math.floor(staleAfterMinutes * 60), 1) * 1000);
    const stale = { status: 'running', lockedAt: { $lt: cutoff } };
    const now = new Date();

    const deadRes = await this.col.updateMany(
      { ...stale, $expr: { $gte: ['$attempts', '$maxAttempts'] } },
      [
        {
          $set: {
            status: 'dead',
            lastError: { $ifNull: ['$lastError', 'abandoned'] },
            lockedAt: null,
            lockedBy: null,
            dedupeActive: null,
            updatedAt: now,
          },
        },
      ],
    );

    let retired = 0;
    let reset = 0;
    const rest = await this.col.find(stale, { projection: { dedupeKey: 1 } }).toArray();
    for (const r of rest) {
      const key: string | null = r.dedupeKey ?? null;
      if (key && !isCleanupKey(key)) {
        const twin = await this.col.findOne({ dedupeActive: key, status: 'pending' }, { projection: { _id: 1 } });
        if (twin) {
          await this.markDone(r._id as any);
          retired++;
          continue;
        }
      }
      try {
        await this.col.updateOne(
          { _id: r._id, status: 'running' },
          { $set: { status: 'pending', lockedAt: null, lockedBy: null, dedupeActive: key, updatedAt: now } },
        );
        reset++;
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
        await this.markDone(r._id as any);
        retired++;
      }
    }
    return { dead: deadRes.modifiedCount, retired, reset };
  }

  async cancelPendingByEntry(tenantId: string, entryId: string, manager?: EntityManager): Promise<number> {
    const res = await this.col.deleteMany({ tenantId, status: 'pending', 'payload.entryId': entryId }, this.opts(manager));
    return res.deletedCount;
  }

  async cancelPendingByQueue(tenantId: string, queueId: string, manager?: EntityManager): Promise<number> {
    const res = await this.col.deleteMany({ tenantId, status: 'pending', 'payload.queueId': queueId }, this.opts(manager));
    return res.deletedCount;
  }

  /** Housekeeping: delete done jobs older than `days`. */
  async purgeDone(days = 7): Promise<number> {
    const res = await this.col.deleteMany({ status: 'done', completedAt: { $lt: new Date(Date.now() - days * 86_400_000) } });
    return res.deletedCount;
  }
}
