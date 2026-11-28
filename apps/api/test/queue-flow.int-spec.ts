import { QueueOperationsService } from '../src/entries/queue-operations.service';
import { auth, bootApp, makeQueue, publicJoin, register, Session, TestApp, unique } from './app';

describe('queue flow', () => {
  let t: TestApp;
  let s: Session;
  beforeAll(async () => {
    t = await bootApp();
    s = await register(t, unique('Flow'));
  });
  afterAll(async () => {
    await t.close();
  });

  const post = (url: string, body: any = {}) => t.http().post(url).set(auth(s)).send(body);
  const get = (url: string) => t.http().get(url).set(auth(s));
  const join = async (slug: string, name: string, extra: any = {}) => {
    const r = await publicJoin(t, slug, { name, ...extra });
    expect(r.status).toBe(201);
    return r.body.data as { entryToken: string; displayCode: string; position: number; etaMinutes: number };
  };
  const entries = async (queueId: string, status?: string) =>
    (await get(`/api/queues/${queueId}/entries${status ? `?status=${status}` : ''}`)).body.data.items as any[];
  const byCode = async (queueId: string, code: string) => (await entries(queueId)).find((e) => e.displayCode === code);

  it('hard delete: clean queue with services and resources deletes; a queue with an entry returns HAS_ENTRIES', async () => {
    const clean = await makeQueue(t, s, {}, { services: [{ name: 'A' }], resources: 2 });
    const del = await t.http().delete(`/api/queues/${clean.queue.id}`).set(auth(s));
    expect(del.status).toBe(200);
    expect((await get(`/api/queues/${clean.queue.id}`)).status).toBe(404);
    const counters = await t.ds.query(`SELECT 1 FROM queue_ticket_counter WHERE queue_id = $1`, [clean.queue.id]);
    expect(counters).toEqual([]);

    const used = await makeQueue(t, s, {}, { resources: 1 });
    await join(used.queue.slug, 'Someone');
    const blocked = await t.http().delete(`/api/queues/${used.queue.id}`).set(auth(s));
    expect(blocked.status).toBe(409);
    expect(blocked.body.data.code).toBe('HAS_ENTRIES');
  });

  it('services and resources are archived when referenced; archived resources vanish and cannot be reactivated', async () => {
    const f = await makeQueue(t, s, { askService: true }, { services: [{ name: 'Cut' }], resources: 1 });
    const joined = await join(f.queue.slug, 'Ref', { serviceId: f.services[0].id });
    expect(joined.displayCode).toMatch(/-001$/);
    await post(`/api/queues/${f.queue.id}/call-next`, { resourceId: f.resources[0].id }).expect(200);
    const svc = await t.http().delete(`/api/services/${f.services[0].id}`).set(auth(s));
    expect(svc.body.data).toEqual({ archived: true });
    const res = await t.http().delete(`/api/resources/${f.resources[0].id}`).set(auth(s));
    expect(res.body.data).toEqual({ archived: true });
    expect((await get(`/api/queues/${f.queue.id}/resources`)).body.data).toEqual([]);
    expect((await t.http().patch(`/api/resources/${f.resources[0].id}/availability`).set(auth(s)).send({ isActive: true })).status).toBe(404);
    // the name is free again and capacity falls back to the implicit single server
    expect((await post(`/api/queues/${f.queue.id}/resources`, { name: 'Counter 1', type: 'counter' })).status).toBe(201);
  });

  it('join with and without a phone, FCFS order, positions and ETA', async () => {
    const f = await makeQueue(t, s, { name: 'Dine In', defaultServiceMinutes: 10, phoneMode: 'optional' }, { resources: 1 });
    const a = await join(f.queue.slug, 'Anna');
    const b = await join(f.queue.slug, 'Ben', { phone: '98765 43210' });
    const c = await join(f.queue.slug, 'Cy');
    expect([a.position, b.position, c.position]).toEqual([1, 2, 3]);
    expect([a.etaMinutes, b.etaMinutes, c.etaMinutes]).toEqual([0, 10, 20]);
    expect([a.displayCode, b.displayCode, c.displayCode]).toEqual(['D-001', 'D-002', 'D-003']);
    const live = (await get(`/api/queues/${f.queue.id}/live`)).body.data;
    expect(live.waiting.map((w: any) => w.displayCode)).toEqual(['D-001', 'D-002', 'D-003']);
    expect(live.waiting[1].phone).toBe('+919876543210');
    expect(live.waiting[0].phone).toBeNull();
    // cancelling the first moves everyone up
    await t.http().post(`/api/public/entries/${a.entryToken}/cancel`).expect(200);
    const view = await t.http().get(`/api/public/entries/${b.entryToken}`);
    expect(view.body.data.position).toBe(1);
    expect(view.body.data.etaMinutes).toBe(0);
  });

  it('two simultaneous call-next requests call different entries', async () => {
    const f = await makeQueue(t, s, {}, { resources: 2 });
    for (const n of ['E1', 'E2', 'E3']) await join(f.queue.slug, n);
    const [x, y] = await Promise.all([post(`/api/queues/${f.queue.id}/call-next`), post(`/api/queues/${f.queue.id}/call-next`)]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect(x.body.data.id).not.toBe(y.body.data.id);
    const called = await entries(f.queue.id, 'called');
    expect(called).toHaveLength(2);
    expect((await post(`/api/queues/${f.queue.id}/call-next`)).status).toBe(200);
    const empty = await post(`/api/queues/${f.queue.id}/call-next`);
    expect(empty.status).toBe(409);
    expect(empty.body.data.code).toBe('QUEUE_EMPTY');
  });

  it('resource rules: busy and inactive resources are refused', async () => {
    const f = await makeQueue(t, s, {}, { resources: 2 });
    await join(f.queue.slug, 'R1');
    await join(f.queue.slug, 'R2');
    await post(`/api/queues/${f.queue.id}/call-next`, { resourceId: f.resources[0].id }).expect(200);
    const busy = await post(`/api/queues/${f.queue.id}/call-next`, { resourceId: f.resources[0].id });
    expect(busy.status).toBe(409);
    expect(busy.body.data.code).toBe('RESOURCE_BUSY');
    await t.http().patch(`/api/resources/${f.resources[1].id}/availability`).set(auth(s)).send({ isActive: false }).expect(200);
    expect((await post(`/api/queues/${f.queue.id}/call-next`, { resourceId: f.resources[1].id })).status).toBe(409);
  });

  it('full state flow: call, start, serve; illegal transitions return 409 with from/action', async () => {
    const f = await makeQueue(t, s, {});
    const a = await join(f.queue.slug, 'Flo');
    const called = (await post(`/api/queues/${f.queue.id}/call-next`)).body.data;
    expect(called.status).toBe('called');
    expect(called.callCount).toBe(1);
    const view = await t.http().get(`/api/public/entries/${a.entryToken}`);
    expect(view.body.data.status).toBe('called');
    expect(view.body.data.graceDeadlineAt).toBeTruthy();
    const recall = await post(`/api/entries/${called.id}/recall`);
    expect(recall.body.data.callCount).toBe(2);
    expect((await post(`/api/entries/${called.id}/start`)).body.data.status).toBe('serving');
    expect((await post(`/api/entries/${called.id}/serve`)).body.data.status).toBe('served');
    const illegal = await post(`/api/entries/${called.id}/cancel`);
    expect(illegal.status).toBe(409);
    expect(illegal.body.data).toMatchObject({ code: 'ILLEGAL_TRANSITION', from: 'served', action: 'cancel' });
    // waiting entries cannot be skipped (only called ones)
    const w = await join(f.queue.slug, 'Wally');
    void w;
    const waiting = (await entries(f.queue.id, 'waiting'))[0];
    const skipWaiting = await post(`/api/entries/${waiting.id}/skip`);
    expect(skipWaiting.status).toBe(409);
  });

  it('concurrent skip and cancel on the same called entry: one wins, one gets 409, no deadlock', async () => {
    const f = await makeQueue(t, s, {});
    await join(f.queue.slug, 'Race');
    const called = (await post(`/api/queues/${f.queue.id}/call-next`)).body.data;
    const [x, y] = await Promise.all([post(`/api/entries/${called.id}/skip`), post(`/api/entries/${called.id}/cancel`)]);
    // skipped entries may still be cancelled, so both can succeed in one order; the other order gives 409 for skip
    const codes = [x.status, y.status].sort();
    expect([[200, 200], [200, 409]]).toContainEqual(codes);
    expect([x.status, y.status]).not.toContain(500);
  });

  it('skip and restore keep called_at; a called, skipped, restored, cancelled entry is not an abandonment', async () => {
    const f = await makeQueue(t, s, {});
    await join(f.queue.slug, 'Keep');
    const called = (await post(`/api/queues/${f.queue.id}/call-next`)).body.data;
    await post(`/api/entries/${called.id}/skip`).expect(200);
    const restored = await post(`/api/entries/${called.id}/restore`, { placement: 'end' });
    expect(restored.body.data.status).toBe('waiting');
    expect(restored.body.data.calledAt).toBe(called.calledAt);
    expect(restored.body.data.callCount).toBe(1);
    await post(`/api/entries/${called.id}/cancel`).expect(200);
    await join(f.queue.slug, 'Gone').then((j) => t.http().post(`/api/public/entries/${j.entryToken}/cancel`).expect(200));
    const sum = (await get(`/api/analytics/summary?queueId=${f.queue.id}`)).body.data;
    expect(sum.joined).toBe(2);
    expect(sum.abandoned).toBe(1);
  });

  it('no-show expiry with the injected clock, then restore; stale and early jobs are handled', async () => {
    const ops = t.app.get(QueueOperationsService);
    const f = await makeQueue(t, s, { noShowGraceSeconds: 60 });
    await join(f.queue.slug, 'Late');
    const called = (await post(`/api/queues/${f.queue.id}/call-next`)).body.data;
    expect(await ops.expireNoShow(s.tenantId, called.id, 99)).toBe('stale');
    t.clock.set(new Date(new Date(called.noShowDeadlineAt).getTime() - 5000));
    expect(await ops.expireNoShow(s.tenantId, called.id, 1)).toBe('rescheduled');
    const pending = await t.ds.query(`SELECT run_at FROM job WHERE type = 'queue.noshow' AND payload->>'entryId' = $1 AND status = 'pending'`, [called.id]);
    expect(pending.length).toBeGreaterThan(0);
    t.clock.set(new Date(new Date(called.noShowDeadlineAt).getTime() + 1000));
    expect(await ops.expireNoShow(s.tenantId, called.id, 1)).toBe('applied');
    expect((await byCode(f.queue.id, called.displayCode)).status).toBe('no_show');
    const restored = await post(`/api/entries/${called.id}/restore`, { placement: 'original' });
    expect(restored.body.data.status).toBe('waiting');
    const sum = (await get(`/api/analytics/summary?queueId=${f.queue.id}`)).body.data;
    expect(sum.noShows).toBe(1);
    expect(sum.noShowRate).toBeGreaterThan(0);
    t.clock.set(new Date());
  });

  it('anonymise: token 404, PII gone, aggregates intact, serving entries are protected', async () => {
    const f = await makeQueue(t, s, {});
    const a = await join(f.queue.slug, 'Private Person', { phone: '9123456789', email: 'p@example.com' });
    const entry = (await entries(f.queue.id))[0];
    const del = await t.http().delete(`/api/public/entries/${a.entryToken}`);
    expect(del.status).toBe(200);
    expect((await t.http().get(`/api/public/entries/${a.entryToken}`)).status).toBe(404);
    expect((await t.http().delete(`/api/public/entries/${a.entryToken}`)).status).toBe(404);
    const row = (await t.ds.query(`SELECT * FROM queue_entry WHERE id = $1`, [entry.id]))[0];
    expect([row.name, row.phone, row.email, row.token_hash, row.notes]).toEqual([null, null, null, null, null]);
    expect(row.anonymised_at).toBeTruthy();
    expect(row.status).toBe('cancelled');
    expect(row.cancelled_by).toBe('customer');
    expect((await get(`/api/analytics/summary?queueId=${f.queue.id}`)).body.data.abandoned).toBe(1);
    expect((await t.http().delete(`/api/entries/${entry.id}`).set(auth(s))).status).toBe(200); // staff no-op

    const b = await join(f.queue.slug, 'In Service');
    void b;
    const called = (await post(`/api/queues/${f.queue.id}/call-next`)).body.data;
    await post(`/api/entries/${called.id}/start`).expect(200);
    const blocked = await t.http().delete(`/api/entries/${called.id}`).set(auth(s));
    expect(blocked.status).toBe(409);
    expect(blocked.body.data.code).toBe('ENTRY_IN_SERVICE');
  });

  it('public queue summary: open, paused, closed, nowServing and estimatedWaitMinutes', async () => {
    const f = await makeQueue(t, s, { defaultServiceMinutes: 7 }, { resources: 1 });
    const open = await t.http().get(`/api/public/queues/${f.queue.slug}`);
    expect(open.body.data).toMatchObject({ state: 'open', waitingCount: 0, estimatedWaitMinutes: 0, nowServing: null });
    await join(f.queue.slug, 'One');
    await join(f.queue.slug, 'Two');
    const busy = (await t.http().get(`/api/public/queues/${f.queue.slug}`)).body.data;
    expect(busy).toMatchObject({ waitingCount: 2, estimatedWaitMinutes: 14 });
    await post(`/api/queues/${f.queue.id}/call-next`).expect(200);
    expect((await t.http().get(`/api/public/queues/${f.queue.slug}`)).body.data.nowServing).toBe(`${f.queue.ticketPrefix}-001`);

    await t.http().patch(`/api/queues/${f.queue.id}`).set(auth(s)).send({ acceptingJoins: false }).expect(200);
    expect((await t.http().get(`/api/public/queues/${f.queue.slug}`)).body.data.state).toBe('paused');
    const paused = await publicJoin(t, f.queue.slug);
    expect(paused.status).toBe(409);
    expect(paused.body.data.code).toBe('QUEUE_CLOSED');

    await t.http().patch(`/api/queues/${f.queue.id}`).set(auth(s)).send({ isActive: false }).expect(200);
    const closed = await t.http().get(`/api/public/queues/${f.queue.slug}`);
    expect(closed.status).toBe(200);
    expect(closed.body.data).toMatchObject({ state: 'closed', services: [], waitingCount: 0, estimatedWaitMinutes: null, nowServing: null });
    expect((await t.http().get('/api/public/queues/does-not-exist')).status).toBe(404);
  });

  it('queue slug / prefix / name rules', async () => {
    const f = await makeQueue(t, s, { name: 'Same Name' });
    const g = await makeQueue(t, s, { name: 'Same Name' });
    expect(g.queue.slug).not.toBe(f.queue.slug);
    expect(g.queue.ticketPrefix).not.toBe(f.queue.ticketPrefix); // free prefix picked in the branch
    const taken = await t.http().post('/api/queues').set(auth(s)).send({ branchId: f.branchId, name: 'X', slug: f.queue.slug });
    expect(taken.body.data.code).toBe('SLUG_TAKEN');
    const reserved = await t.http().post('/api/queues').set(auth(s)).send({ branchId: f.branchId, name: 'X', slug: 'dashboard' });
    expect(reserved.body.data.code).toBe('SLUG_RESERVED');
    const prefix = await t.http().post('/api/queues').set(auth(s)).send({ branchId: f.branchId, name: 'Y', ticketPrefix: f.queue.ticketPrefix.toLowerCase() });
    expect(prefix.body.data.code).toBe('PREFIX_TAKEN');
    const strat = await t.http().post('/api/queues').set(auth(s)).send({ branchId: f.branchId, name: 'Z', strategyKey: 'nope' });
    expect(strat.body.data.code).toBe('STRATEGY_UNKNOWN');
    const dupSvc = await makeQueue(t, s, {}, { services: [{ name: 'Cut' }] });
    const again = await post(`/api/queues/${dupSvc.queue.id}/services`, { name: 'cut' });
    expect(again.body.data.code).toBe('NAME_TAKEN');
    expect((await post('/api/queues', { branchId: f.branchId, name: 'W', defaultServiceMinutes: 0 })).status).toBe(400);
  });

  it('QR encodes the join URL', async () => {
    const f = await makeQueue(t, s, {});
    const link = await get(`/api/queues/${f.queue.id}/link`);
    expect(link.body.data.url).toBe(`http://localhost:4200/q/${f.queue.slug}`);
    const png = await get(`/api/queues/${f.queue.id}/qr?format=png&size=256`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(png.status).toBe(200);
    expect((png.body as Buffer).subarray(1, 4).toString()).toBe('PNG');
    expect((await get(`/api/queues/${f.queue.id}/qr?format=svg`)).status).toBe(200);
    expect((await get(`/api/queues/${f.queue.id}/qr?size=5000`)).status).toBe(400);
  });
});
