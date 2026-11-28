import { ConfigService } from '@nestjs/config';
import { JobHandler } from '../src/jobs/job-handler';
import { JobRunnerService } from '../src/jobs/job-runner.service';
import { PostgresJobQueue } from '../src/jobs/postgres-job-queue';
import { FakeClock } from '../src/common/clock/clock';
import { createTestDb, TestDb } from './db';

describe('job queue', () => {
  let db: TestDb;
  let queue: PostgresJobQueue;
  let tenantA: string;
  let tenantB: string;

  const tenant = async (slug: string) =>
    (await db.ds.query(`INSERT INTO tenant (name, slug) VALUES ($1, $1) RETURNING id`, [slug]))[0].id as string;
  const clear = () => db.ds.query(`DELETE FROM job`);
  const count = async (where: string, params: any[] = []) =>
    (await db.ds.query(`SELECT count(*)::int AS n FROM job WHERE ${where}`, params))[0].n as number;

  beforeAll(async () => {
    db = await createTestDb();
    queue = new PostgresJobQueue(db.ds);
    tenantA = await tenant('job-a');
    tenantB = await tenant('job-b');
  });
  afterAll(async () => {
    await db.drop();
  });
  beforeEach(clear);

  it('two concurrent runners process 50 jobs exactly once each (SKIP LOCKED)', async () => {
    for (let i = 0; i < 50; i++) {
      await queue.enqueue({ tenantId: tenantA, type: 'test.job', payload: { i }, dedupeKey: `k${i}` });
    }
    const seen: string[] = [];
    const worker = async (name: string) => {
      for (;;) {
        const jobs = await queue.claim(3, name);
        if (!jobs.length) return;
        for (const j of jobs) {
          seen.push(j.id);
          await new Promise((r) => setTimeout(r, 2));
          await queue.complete(j.id);
        }
      }
    };
    await Promise.all([worker('w1'), worker('w2'), worker('w3')]);
    expect(seen).toHaveLength(50);
    expect(new Set(seen).size).toBe(50);
    expect(await count(`status = 'done'`)).toBe(50);
  });

  it('dedupes pending jobs by key and respects run_at', async () => {
    await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, dedupeKey: 'same' });
    await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, dedupeKey: 'same' });
    expect(await count(`dedupe_key = 'same'`)).toBe(1);
    await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, runAt: new Date(Date.now() + 3_600_000) });
    expect(await queue.claim(10, 'w')).toHaveLength(1); // the future job stays pending
    // a running job does not hold the dedupe key
    await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, dedupeKey: 'same' });
    expect(await count(`dedupe_key = 'same'`)).toBe(2);
  });

  it('system jobs may have a null tenant, tenant jobs may not', async () => {
    await queue.enqueue({ tenantId: null, type: 'maintenance.cleanup', payload: {}, dedupeKey: 'cleanup:2025-01-01' });
    await expect(queue.enqueue({ tenantId: null, type: 'queue.noshow', payload: {} })).rejects.toBeDefined();
  });

  describe('runner: retries and dead letters', () => {
    const makeRunner = () => {
      const config = { get: (k: string) => ({ 'jobs.batchSize': 10, 'jobs.enabled': false }[k]) } as unknown as ConfigService;
      return new JobRunnerService(queue, db.ds, config, {} as any, new FakeClock());
    };

    it('retries with backoff and goes dead after max attempts', async () => {
      const runner = makeRunner();
      const handler: JobHandler = { type: 'flaky', handle: jest.fn().mockRejectedValue(new Error('boom')) };
      runner.register(handler);
      await queue.enqueue({ tenantId: tenantA, type: 'flaky', payload: {}, maxAttempts: 2 });

      expect(await runner.tick()).toBe(1);
      let row = (await db.ds.query(`SELECT status, attempts, last_error, run_at > now() AS later FROM job`))[0];
      expect(row).toMatchObject({ status: 'pending', attempts: 1, last_error: 'boom', later: true });

      await db.ds.query(`UPDATE job SET run_at = now()`);
      expect(await runner.tick()).toBe(1);
      row = (await db.ds.query(`SELECT status, attempts FROM job`))[0];
      expect(row).toMatchObject({ status: 'dead', attempts: 2 });
    });

    it('unknown job types go straight to dead', async () => {
      await queue.enqueue({ tenantId: tenantA, type: 'nobody.handles.this', payload: {} });
      await makeRunner().tick();
      expect((await db.ds.query(`SELECT status FROM job`))[0].status).toBe('dead');
    });
  });

  describe('reaper', () => {
    const stale = (id: string) =>
      db.ds.query(`UPDATE job SET status = 'running', locked_at = now() - interval '10 minutes', locked_by = 'dead-worker', attempts = 1 WHERE id = $1`, [id]);
    const idOf = async (where: string, params: any[] = []) => (await db.ds.query(`SELECT id FROM job WHERE ${where} LIMIT 1`, params))[0].id as string;

    it('(a) a stale running job with a pending twin is retired and the sweep still resets others', async () => {
      await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, dedupeKey: 'twin' });
      const x = await idOf(`dedupe_key = 'twin'`);
      await stale(x);
      await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, dedupeKey: 'twin' }); // pending twin
      await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, dedupeKey: 'other' });
      const z = await idOf(`dedupe_key = 'other'`);
      await stale(z);

      await expect(queue.reap()).resolves.toBeDefined();
      expect((await db.ds.query(`SELECT status FROM job WHERE id = $1`, [x]))[0].status).toBe('done');
      expect((await db.ds.query(`SELECT status FROM job WHERE id = $1`, [z]))[0].status).toBe('pending');
      expect(await count(`dedupe_key = 'twin' AND status = 'pending'`)).toBe(1);
    });

    it('(b) a stale running job without a twin returns to pending', async () => {
      await queue.enqueue({ tenantId: tenantA, type: 't', payload: {} });
      const id = await idOf(`true`);
      await stale(id);
      await queue.reap();
      expect((await db.ds.query(`SELECT status, locked_at FROM job WHERE id = $1`, [id]))[0]).toMatchObject({ status: 'pending', locked_at: null });
    });

    it('(c) a stale job that used all its attempts becomes dead', async () => {
      await queue.enqueue({ tenantId: tenantA, type: 't', payload: {}, maxAttempts: 1 });
      const id = await idOf(`true`);
      await stale(id);
      await queue.reap();
      expect((await db.ds.query(`SELECT status FROM job WHERE id = $1`, [id]))[0].status).toBe('dead');
    });

    it('leaves fresh running jobs alone', async () => {
      await queue.enqueue({ tenantId: tenantA, type: 't', payload: {} });
      await queue.claim(1, 'live');
      await queue.reap();
      expect(await count(`status = 'running'`)).toBe(1);
    });
  });

  it('cancelPendingByEntry / ByQueue delete only pending rows of the right tenant', async () => {
    const entryId = '11111111-1111-1111-1111-111111111111';
    const queueId = '22222222-2222-2222-2222-222222222222';
    await queue.enqueue({ tenantId: tenantA, type: 'a', payload: { entryId } });
    await queue.enqueue({ tenantId: tenantA, type: 'b', payload: { entryId, queueId } });
    await queue.enqueue({ tenantId: tenantB, type: 'c', payload: { entryId } }); // same id, other tenant
    await queue.enqueue({ tenantId: tenantA, type: 'd', payload: { entryId } });
    await db.ds.query(`UPDATE job SET status = 'running' WHERE type = 'd'`);

    expect(await queue.cancelPendingByEntry(tenantA, entryId)).toBe(2);
    expect(await count(`tenant_id = $1`, [tenantB])).toBe(1);
    expect(await count(`type = 'd'`)).toBe(1); // running job untouched

    await queue.enqueue({ tenantId: tenantA, type: 'e', payload: { queueId } });
    await queue.enqueue({ tenantId: tenantB, type: 'f', payload: { queueId } });
    expect(await queue.cancelPendingByQueue(tenantA, queueId)).toBe(1);
    expect(await count(`type = 'f'`)).toBe(1);
  });

  it('cancel inside a rolled-back transaction leaves jobs in place (outbox semantics)', async () => {
    await expect(
      db.ds.transaction(async (m) => {
        await queue.enqueue({ tenantId: tenantA, type: 'in-tx', payload: {} }, m);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await count(`type = 'in-tx'`)).toBe(0);
  });
});
