import { JobRunnerService } from '../src/jobs/job-runner.service';
import { auth, bootApp, makeQueue, publicJoin, register, Session, TestApp, unique } from './app';

describe('system jobs', () => {
  let t: TestApp;
  let s: Session;
  let runner: JobRunnerService;
  beforeAll(async () => {
    t = await bootApp();
    s = await register(t, unique('Sys'));
    runner = t.app.get(JobRunnerService);
  });
  afterAll(async () => {
    await t.close();
  });

  const due = () => t.ds.query(`UPDATE job SET run_at = now() WHERE status = 'pending'`);

  it('maintenance.cleanup with a null tenant inserts, is claimed and completes', async () => {
    await t.ds.query(`DELETE FROM job WHERE type = 'maintenance.cleanup'`);
    await t.ds.query(
      `INSERT INTO job (tenant_id, type, payload, status, completed_at, created_at) VALUES (NULL, 'old.thing', '{}', 'done', now() - interval '10 days', now() - interval '10 days')`,
    );
    await t.app.get(JobRunnerService)['queue'].enqueue({ tenantId: null, type: 'maintenance.cleanup', payload: {}, dedupeKey: 'cleanup:manual' });
    await due();
    await runner.tick();
    const cleanup = await t.ds.query(`SELECT status, tenant_id FROM job WHERE type = 'maintenance.cleanup'`);
    expect(cleanup[0]).toMatchObject({ status: 'done', tenant_id: null });
    expect(await t.ds.query(`SELECT 1 FROM job WHERE type = 'old.thing'`)).toEqual([]); // 7+ day old done jobs purged
  });

  it('the sweeper called 10 times on the same date leaves exactly one cleanup:<date> row', async () => {
    await t.ds.query(`DELETE FROM job WHERE type = 'maintenance.cleanup'`);
    for (let i = 0; i < 10; i++) await runner.sweep();
    const day = t.clock.now().toISOString().slice(0, 10);
    expect((await t.ds.query(`SELECT count(*)::int AS n FROM job WHERE dedupe_key = $1`, [`cleanup:${day}`]))[0].n).toBe(1);
    // even after it has run (status done) the wider unique index blocks a second one
    await due();
    await runner.tick();
    await runner.sweep();
    await runner.sweep();
    expect((await t.ds.query(`SELECT count(*)::int AS n FROM job WHERE dedupe_key = $1`, [`cleanup:${day}`]))[0].n).toBe(1);
  });

  it('a queue.noshow job claimed before the app clock reaches the deadline re-enqueues itself, then applies no_show', async () => {
    const f = await makeQueue(t, s, { noShowGraceSeconds: 60 });
    await publicJoin(t, f.queue.slug);
    const called = (await t.http().post(`/api/queues/${f.queue.id}/call-next`).set(auth(s))).body.data;
    const deadline = new Date(called.noShowDeadlineAt).getTime();

    // DB claims the job "early" relative to the app clock
    t.clock.set(new Date(deadline - 3000));
    await due();
    await runner.tick();
    const rescheduled = await t.ds.query(`SELECT status, run_at FROM job WHERE type = 'queue.noshow' AND payload->>'entryId' = $1 ORDER BY created_at`, [called.id]);
    expect(rescheduled.map((r: any) => r.status)).toEqual(expect.arrayContaining(['done', 'pending']));
    expect((await t.ds.query(`SELECT status FROM queue_entry WHERE id = $1`, [called.id]))[0].status).toBe('called');

    t.clock.set(new Date(deadline + 5000));
    await due();
    await runner.tick();
    expect((await t.ds.query(`SELECT status FROM queue_entry WHERE id = $1`, [called.id]))[0].status).toBe('no_show');
    t.clock.set(new Date());
  });

  it('noshow.recover re-creates a lost job so a called entry cannot stay called forever', async () => {
    const f = await makeQueue(t, s, {});
    await publicJoin(t, f.queue.slug);
    const called = (await t.http().post(`/api/queues/${f.queue.id}/call-next`).set(auth(s))).body.data;
    await t.ds.query(`DELETE FROM job WHERE type = 'queue.noshow' AND payload->>'entryId' = $1`, [called.id]);
    await t.ds.query(`UPDATE queue_entry SET no_show_deadline_at = now() - interval '5 minutes' WHERE id = $1`, [called.id]);
    await runner.sweep();
    expect((await t.ds.query(`SELECT count(*)::int AS n FROM job WHERE type = 'queue.noshow' AND payload->>'entryId' = $1 AND status = 'pending'`, [called.id]))[0].n).toBe(1);
    await runner.sweep(); // deduped
    expect((await t.ds.query(`SELECT count(*)::int AS n FROM job WHERE type = 'queue.noshow' AND payload->>'entryId' = $1 AND status = 'pending'`, [called.id]))[0].n).toBe(1);
    t.clock.set(new Date(Date.now() + 10 * 60_000));
    await due();
    await runner.tick();
    expect((await t.ds.query(`SELECT status FROM queue_entry WHERE id = $1`, [called.id]))[0].status).toBe('no_show');
    t.clock.set(new Date());
  });

  it('sweeper enqueues timed evaluations for queues with a minutes threshold', async () => {
    const f = await makeQueue(t, s, { approachingThresholdMinutes: 15, approachingThresholdPositions: null });
    await publicJoin(t, f.queue.slug);
    await t.ds.query(`DELETE FROM job WHERE type = 'queue.evaluate'`);
    await runner.sweep();
    expect((await t.ds.query(`SELECT count(*)::int AS n FROM job WHERE type = 'queue.evaluate' AND payload->>'queueId' = $1`, [f.queue.id]))[0].n).toBe(1);
  });

  it('deleting an empty queue cancels its pending jobs (cancelPendingByQueue)', async () => {
    const f = await makeQueue(t, s, {});
    await t.ds.query(`INSERT INTO job (tenant_id, type, payload) VALUES ($1, 'queue.evaluate', $2::jsonb)`, [s.tenantId, JSON.stringify({ queueId: f.queue.id })]);
    await t.http().delete(`/api/queues/${f.queue.id}`).set(auth(s)).expect(200);
    expect((await t.ds.query(`SELECT count(*)::int AS n FROM job WHERE payload->>'queueId' = $1`, [f.queue.id]))[0].n).toBe(0);
  });
});
