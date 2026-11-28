import { QueueOperationsService } from '../src/entries/queue-operations.service';
import { auth, bootApp, makeQueue, publicJoin, register, Session, TestApp, unique } from './app';

describe('analytics', () => {
  let t: TestApp;
  let s: Session;
  let queueId: string;
  let slug: string;
  const T = new Date('2025-06-10T09:30:00Z'); // 15:00 in Asia/Kolkata
  const at = (min: number) => new Date(T.getTime() + min * 60_000);
  const post = (url: string, body: any = {}) => t.http().post(url).set(auth(s)).send(body);
  const get = (url: string) => t.http().get(url).set(auth(s));

  beforeAll(async () => {
    t = await bootApp();
    s = await register(t, unique('Stats'));
    const f = await makeQueue(t, s, { noShowGraceSeconds: 60 });
    queueId = f.queue.id;
    slug = f.queue.slug;

    // three people join at 15:00 IST
    t.clock.set(T);
    const e1 = (await publicJoin(t, slug, { name: 'Served' })).body.data;
    const e2 = (await publicJoin(t, slug, { name: 'Abandoned' })).body.data;
    const e3 = (await publicJoin(t, slug, { name: 'No show' })).body.data;
    void e1;

    // e2 leaves before being called
    await t.http().post(`/api/public/entries/${e2.entryToken}/cancel`).expect(200);
    // e1: called after 5 minutes, served after 10 more
    t.clock.set(at(5));
    const c1 = (await post(`/api/queues/${queueId}/call-next`)).body.data;
    t.clock.set(at(5));
    await post(`/api/entries/${c1.id}/start`).expect(200);
    t.clock.set(at(15));
    await post(`/api/entries/${c1.id}/serve`).expect(200);
    // e3: called, never shows up
    t.clock.set(at(16));
    const c3 = (await post(`/api/queues/${queueId}/call-next`)).body.data;
    t.clock.set(at(20));
    await t.app.get(QueueOperationsService).expireNoShow(s.tenantId, c3.id, 1);
    void e3;
  });
  afterAll(async () => {
    await t.close();
  });

  const range = '?from=2025-06-10&to=2025-06-10';

  it('summary: counts, averages and the abandonment / no-show definitions', async () => {
    const r = (await get(`/api/analytics/summary${range}`)).body.data;
    expect(r).toMatchObject({ joined: 3, served: 1, abandoned: 1, noShows: 1 });
    expect(r.avgWaitMin).toBeCloseTo(5, 1);
    expect(r.avgServiceMin).toBeCloseTo(10, 1);
    expect(r.abandonmentRate).toBeCloseTo(1 / 3, 5);
    expect(r.noShowRate).toBeCloseTo(1 / 3, 5);
  });

  it('hourly buckets use the tenant timezone and always cover 0..23; peak hour is 15', async () => {
    const r = (await get(`/api/analytics/hourly${range}`)).body.data;
    expect(r.buckets).toHaveLength(24);
    expect(r.buckets[15].joined).toBe(3);
    expect(r.buckets[9].joined).toBe(0); // UTC hour would have been 9
    expect(r.peakHour).toBe(15);
    expect(r.buckets[15].avgWaitMin).toBeCloseTo(5, 1);
  });

  it('daily rows and queue / branch grouping', async () => {
    const d = (await get(`/api/analytics/daily${range}`)).body.data;
    expect(d.days).toEqual([expect.objectContaining({ day: '2025-06-10', joined: 3, served: 1 })]);
    const g = (await get(`/api/analytics/summary${range}&groupBy=queue`)).body.data;
    expect(g.groups).toHaveLength(1);
    expect(g.groups[0]).toMatchObject({ id: queueId, joined: 3 });
    expect((await get(`/api/analytics/summary${range}&groupBy=branch`)).body.data.groups[0].joined).toBe(3);
    expect((await get(`/api/analytics/summary${range}&queueId=${queueId}`)).body.data.joined).toBe(3);
  });

  it('range validation and the empty range', async () => {
    const big = await get('/api/analytics/summary?from=2024-01-01&to=2025-06-10');
    expect(big.status).toBe(400);
    expect(big.body.data.code).toBe('RANGE_TOO_LARGE');
    expect((await get('/api/analytics/summary?from=2025-06-10&to=2025-06-01')).status).toBe(400);
    expect((await get('/api/analytics/summary?from=nope')).status).toBe(400);
    const empty = (await get('/api/analytics/summary?from=2025-01-01&to=2025-01-02')).body.data;
    expect(empty).toMatchObject({ joined: 0, abandonmentRate: null, noShowRate: null });
  });

  it('staff cannot read analytics', async () => {
    const staff = await t.http().post('/api/staff').set(auth(s)).send({ email: `${unique('a')}@example.com`, name: 'a', password: 'Passw0rd!long', role: 'staff' });
    const login = await t.http().post('/api/auth/login').send({ email: staff.body.data.email, password: 'Passw0rd!long' });
    expect((await t.http().get('/api/analytics/summary').set('Authorization', `Bearer ${login.body.data.accessToken}`)).status).toBe(403);
  });
});
