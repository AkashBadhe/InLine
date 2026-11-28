import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { Document } from 'mongodb';
import { JobHandler } from '../src/jobs/job-handler';
import { JobRunnerService } from '../src/jobs/job-runner.service';
import { MongoJobQueue } from '../src/jobs/mongo-job-queue';
import { FakeClock } from '../src/common/clock/clock';
import { createTestDb, TestDb } from './db';

describe('job queue', () => {
  let db: TestDb;
  let queue: MongoJobQueue;
  let tenantA: string;
  let tenantB: string;

  const jobs = () => db.ds.collection('job');
  const tenant = async (slug: string) => {
    const id = randomUUID();
    await db.ds.collection('tenant').insertOne({ _id: id as any, name: slug, slug });
    return id;
  };
  const clear = () => jobs().deleteMany({});
  const count = (filter: Document) => jobs().countDocuments(filter);
  const idOf = async (filter: Document) => String((await jobs().findOne(filter))!._id);

  beforeAll(async () => {
    db = await createTestDb();
    queue = new MongoJobQueue(db.ds);
    tenantA = await tenant('job-a');
    tenantB = await tenant('job-b');
  });
  afterAll(async () => {
    await db.drop();
  });
  beforeEach(clear);

  it('three concurrent workers process 50 jobs exactly once each (atomic claim)', async () => {
    for (let i = 0; i < 50; i++) {
      await queue.enqueue({ tenantId: tenantA, type: 'test.job', payload: { i }, dedupeKey: `k${i}` });
    }
    const seen: string[] = [];
    const worker = async (name: string) => {
      for (;;) {
        const claimed = await queue.claim(3, name);
        if (!claimed.length) return;
        for (const j of claimed) {
          seen.push(j.id);
          await new Promise((r) => setTimeout(r, 2));
          await queue.complete(j.id);
        }
      }
    };
    await Promise.all([worker('w1'), worker('w2'), worker('w3')]);
    expect(seen).toHaveLength(50);
    expect(new Set(seen).size).toBe(50);
    expect(await count({ status: 'done' })).toBe(50);
  });

  it('dedupes pending jobs by key and respects runAt', async () => {
    await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, dedupeKey: 'same' });
    await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, dedupeKey: 'same' });
    expect(await count({ dedupeKey: 'same' })).toBe(1);
    await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, runAt: new Date(Date.now() + 3_600_000) });
    expect(await queue.claim(10, 'w')).toHaveLength(1); // the future job stays pending
    // a running job does not hold the dedupe key
    await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, dedupeKey: 'same' });
    expect(await count({ dedupeKey: 'same' })).toBe(2);
  });

  it('cleanup:* keys stay unique while pending, running and done', async () => {
    await queue.enqueue({ tenantId: null, type: 'maintenance.cleanup', payload: {}, dedupeKey: 'cleanup:2025-01-01' });
    const [claimed] = await queue.claim(1, 'w');
    await queue.complete(claimed.id);
    await queue.enqueue({ tenantId: null, type: 'maintenance.cleanup', payload: {}, dedupeKey: 'cleanup:2025-01-01' });
    expect(await count({ dedupeKey: 'cleanup:2025-01-01' })).toBe(1);
  });

  it('system jobs may have a null tenant, tenant jobs may not', async () => {
    await queue.enqueue({ tenantId: null, type: 'maintenance.cleanup', payload: {}, dedupeKey: 'cleanup:2025-01-02' });
    await expect(queue.enqueue({ tenantId: null, type: 'queue.noshow', payload: {} })).rejects.toBeDefined();
  });

  describe('runner: retries and dead letters', () => {
    const makeRunner = () => {
      const config = { get: (k: string) => ({ 'jobs.batchSize': 10, 'jobs.enabled': false })[k] } as unknown as ConfigService;
      return new JobRunnerService(queue, db.ds, config, {} as any, new FakeClock());
    };

    it('retries with backoff and goes dead after max attempts', async () => {
      const runner = makeRunner();
      const handler: JobHandler = { type: 'flaky', handle: jest.fn().mockRejectedValue(new Error('boom')) };
      runner.register(handler);
      await queue.enqueue({ tenantId: tenantA, type: 'flaky', payload: {}, maxAttempts: 2 });

      expect(await runner.tick()).toBe(1);
      let row = (await jobs().findOne({}))!;
      expect(row).toMatchObject({ status: 'pending', attempts: 1, lastError: 'boom' });
      expect(row.runAt.getTime()).toBeGreaterThan(Date.now());

      await jobs().updateMany({}, { $set: { runAt: new Date() } });
      expect(await runner.tick()).toBe(1);
      row = (await jobs().findOne({}))!;
      expect(row).toMatchObject({ status: 'dead', attempts: 2 });
    });

    it('unknown job types go straight to dead', async () => {
      await queue.enqueue({ tenantId: tenantA, type: 'nobody.handles.this', payload: {} });
      await makeRunner().tick();
      expect((await jobs().findOne({}))!.status).toBe('dead');
    });
  });

  describe('reaper', () => {
    const stale = (id: string) =>
      jobs().updateOne(
        { _id: id as any },
        { $set: { status: 'running', lockedAt: new Date(Date.now() - 10 * 60_000), lockedBy: 'dead-worker', attempts: 1, dedupeActive: null } },
      );

    it('(a) a stale running job with a pending twin is retired and the sweep still resets others', async () => {
      await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, dedupeKey: 'twin' });
      const x = await idOf({ dedupeKey: 'twin' });
      await stale(x);
      await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, dedupeKey: 'twin' }); // pending twin
      await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, dedupeKey: 'other' });
      const z = await idOf({ dedupeKey: 'other' });
      await stale(z);

      await expect(queue.reap()).resolves.toBeDefined();
      expect((await jobs().findOne({ _id: x as any }))!.status).toBe('done');
      expect((await jobs().findOne({ _id: z as any }))!.status).toBe('pending');
      expect(await count({ dedupeKey: 'twin', status: 'pending' })).toBe(1);
    });

    it('(b) a stale running job without a twin returns to pending', async () => {
      await queue.enqueue({ tenantId: tenantA, type: 't', payload: {} });
      const id = await idOf({});
      await stale(id);
      await queue.reap();
      expect(await jobs().findOne({ _id: id as any })).toMatchObject({ status: 'pending', lockedAt: null });
    });

    it('(c) a stale job that used all its attempts becomes dead', async () => {
      await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, maxAttempts: 1 });
      const id = await idOf({});
      await stale(id);
      await queue.reap();
      expect((await jobs().findOne({ _id: id as any }))!.status).toBe('dead');
    });

    it('leaves fresh running jobs alone', async () => {
      await queue.enqueue({ tenantId: tenantA, type: 't', payload: {} });
      await queue.claim(1, 'live');
      await queue.reap();
      expect(await count({ status: 'running' })).toBe(1);
    });
  });

  it('cancelPendingByEntry / ByQueue delete only pending jobs of the right tenant', async () => {
    const entryId = '11111111-1111-1111-1111-111111111111';
    const queueId = '22222222-2222-2222-2222-222222222222';
    await queue.enqueue({ tenantId: tenantA, type: 'a', payload: { entryId } });
    await queue.enqueue({ tenantId: tenantA, type: 'b', payload: { entryId, queueId } });
    await queue.enqueue({ tenantId: tenantB, type: 'c', payload: { entryId } }); // same id, other tenant
    await queue.enqueue({ tenantId: tenantA, type: 'd', payload: { entryId } });
    await jobs().updateMany({ type: 'd' }, { $set: { status: 'running' } });

    expect(await queue.cancelPendingByEntry(tenantA, entryId)).toBe(2);
    expect(await count({ tenantId: tenantB })).toBe(1);
    expect(await count({ type: 'd' })).toBe(1); // running job untouched

    await queue.enqueue({ tenantId: tenantA, type: 'e', payload: { queueId } });
    await queue.enqueue({ tenantId: tenantB, type: 'f', payload: { queueId } });
    expect(await queue.cancelPendingByQueue(tenantA, queueId)).toBe(1);
    expect(await count({ type: 'f' })).toBe(1);
  });

  it('enqueue inside a rolled-back transaction leaves no job (outbox semantics)', async () => {
    await expect(
      db.ds.transaction(async (m) => {
        await queue.enqueue({ tenantId: tenantA, type: 'in-tx', payload: {} }, m);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await count({ type: 'in-tx' })).toBe(0);
  });
});
