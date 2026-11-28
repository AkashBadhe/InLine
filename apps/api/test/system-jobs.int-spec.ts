import { randomUUID } from 'crypto';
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

  const jobs = () => t.ds.collection('job');
  const entries = () => t.ds.collection('queue_entry');
  const due = () => jobs().updateMany({ status: 'pending' }, { $set: { runAt: new Date() } });
  const entryStatus = async (id: string) => (await entries().findOne({ _id: id as any }))!.status;
  const noshowJobs = (entryId: string, extra: Record<string, unknown> = {}) =>
    jobs().countDocuments({ type: 'queue.noshow', 'payload.entryId': entryId, ...extra });

  it('maintenance.cleanup with a null tenant inserts, is claimed and completes', async () => {
    await jobs().deleteMany({ type: 'maintenance.cleanup' });
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000);
    await jobs().insertOne({
      _id: randomUUID() as any,
      tenantId: null,
      type: 'old.thing',
      payload: {},
      status: 'done',
      runAt: tenDaysAgo,
      completedAt: tenDaysAgo,
      createdAt: tenDaysAgo,
      dedupeActive: null,
    });
    await t.app.get(JobRunnerService)['queue'].enqueue({ tenantId: null, type: 'maintenance.cleanup', payload: {}, dedupeKey: 'cleanup:manual' });
    await due();
    await runner.tick();
    const cleanup = await jobs().find({ type: 'maintenance.cleanup' }).toArray();
    expect(cleanup[0]).toMatchObject({ status: 'done', tenantId: null });
    expect(await jobs().countDocuments({ type: 'old.thing' })).toBe(0); // 7+ day old done jobs purged
  });

  it('the sweeper called 10 times on the same date leaves exactly one cleanup:<date> job', async () => {
    await jobs().deleteMany({ type: 'maintenance.cleanup' });
    for (let i = 0; i < 10; i++) await runner.sweep();
    const day = t.clock.now().toISOString().slice(0, 10);
    expect(await jobs().countDocuments({ dedupeKey: `cleanup:${day}` })).toBe(1);
    // even after it has run (status done) the cleanup dedupe key blocks a second one
    await due();
    await runner.tick();
    await runner.sweep();
    await runner.sweep();
    expect(await jobs().countDocuments({ dedupeKey: `cleanup:${day}` })).toBe(1);
  });

  it('a queue.noshow job claimed before the app clock reaches the deadline re-enqueues itself, then applies no_show', async () => {
    const f = await makeQueue(t, s, { noShowGraceSeconds: 60 });
    await publicJoin(t, f.queue.slug);
    const called = (await t.http().post(`/api/queues/${f.queue.id}/call-next`).set(auth(s))).body.data;
    const deadline = new Date(called.noShowDeadlineAt).getTime();

    // the job queue claims the job "early" relative to the app clock
    t.clock.set(new Date(deadline - 3000));
    await due();
    await runner.tick();
    const rescheduled = await jobs().find({ type: 'queue.noshow', 'payload.entryId': called.id }).sort({ createdAt: 1 }).toArray();
    expect(rescheduled.map((r: any) => r.status)).toEqual(expect.arrayContaining(['done', 'pending']));
    expect(await entryStatus(called.id)).toBe('called');

    t.clock.set(new Date(deadline + 5000));
    await due();
    await runner.tick();
    expect(await entryStatus(called.id)).toBe('no_show');
    t.clock.set(new Date());
  });

  it('noshow.recover: a called entry whose job was lost still becomes no_show', async () => {
    const f = await makeQueue(t, s, {});
    await publicJoin(t, f.queue.slug);
    const called = (await t.http().post(`/api/queues/${f.queue.id}/call-next`).set(auth(s))).body.data;
    await jobs().deleteMany({ type: 'queue.noshow', 'payload.entryId': called.id });
    await entries().updateOne({ _id: called.id }, { $set: { noShowDeadlineAt: new Date(Date.now() - 5 * 60_000) } });
    await runner.sweep();
    expect(await noshowJobs(called.id, { status: 'pending' })).toBe(1);
    await runner.sweep(); // deduped
    expect(await noshowJobs(called.id, { status: 'pending' })).toBe(1);
    t.clock.set(new Date(Date.now() + 10 * 60_000));
    await due();
    await runner.tick();
    expect(await entryStatus(called.id)).toBe('no_show');
    t.clock.set(new Date());
  });

  it('the sweeper enqueues a timed evaluation for queues with a minutes threshold and waiting entries', async () => {
    const f = await makeQueue(t, s, { approachingThresholdMinutes: 15, approachingThresholdPositions: null });
    await publicJoin(t, f.queue.slug);
    await jobs().deleteMany({ type: 'queue.evaluate' });
    await runner.sweep();
    expect(await jobs().countDocuments({ type: 'queue.evaluate', 'payload.queueId': f.queue.id })).toBe(1);
  });

  it('deleting an empty queue cancels its pending jobs (cancelPendingByQueue)', async () => {
    const f = await makeQueue(t, s, {});
    await t.app.get(JobRunnerService)['queue'].enqueue({ tenantId: s.tenantId, type: 'queue.evaluate', payload: { queueId: f.queue.id } });
    await t.http().delete(`/api/queues/${f.queue.id}`).set(auth(s)).expect(200);
    expect(await jobs().countDocuments({ 'payload.queueId': f.queue.id })).toBe(0);
  });
});
