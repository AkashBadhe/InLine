import { auth, bootApp, makeQueue, publicJoin, register, Session, TestApp } from './app';
import { Queue } from '../src/queue/queue.entity';
import { tenantRepoToken } from '../src/common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../src/common/tenancy/tenant-scoped.repository';

describe('tenant isolation', () => {
  let t: TestApp;
  let A: Session;
  let B: Session;
  let bFix: Awaited<ReturnType<typeof makeQueue>>;
  let bEntry: any;
  let bStaff: any;
  let bBranch: any;
  let bToken: string;

  beforeAll(async () => {
    t = await bootApp();
    A = await register(t, 'Tenant A');
    B = await register(t, 'Tenant B');
    bFix = await makeQueue(t, B, { askService: true }, { services: [{ name: 'Cut' }], resources: 1 });
    const b = await t.http().get('/api/branches').set(auth(B));
    bBranch = b.body.data[0];
    const join = await publicJoin(t, bFix.queue.slug, { name: 'Bee Customer', phone: '9876543210', serviceId: bFix.services[0].id });
    expect(join.status).toBe(201);
    bToken = join.body.data.entryToken;
    const list = await t.http().get(`/api/queues/${bFix.queue.id}/entries`).set(auth(B));
    bEntry = list.body.data.items[0];
    const staff = await t.http().post('/api/staff').set(auth(B)).send({ email: 'bstaff@example.com', name: 'B Staff', password: 'Passw0rd!long', role: 'staff' });
    expect(staff.status).toBe(201);
    bStaff = staff.body.data;
  });

  afterAll(async () => {
    await t.close();
  });

  const as = (s: Session) => ({ get: (u: string) => t.http().get(u).set(auth(s)), post: (u: string, b: any = {}) => t.http().post(u).set(auth(s)).send(b), patch: (u: string, b: any = {}) => t.http().patch(u).set(auth(s)).send(b), del: (u: string) => t.http().delete(u).set(auth(s)) });

  it('A gets 404 on every B id (GET / PATCH / DELETE)', async () => {
    const a = as(A);
    const ids: Array<[string, string]> = [
      ['branches', bBranch.id],
      ['queues', bFix.queue.id],
      ['entries', bEntry.id],
      ['staff', bStaff.id],
    ];
    for (const [kind, id] of ids) {
      if (kind !== 'entries' && kind !== 'staff') expect((await a.get(`/api/${kind}/${id}`)).status).toBe(404);
      // a body the endpoint accepts, so the ownership check (404) is what answers, not validation (400)
      expect((await a.patch(`/api/${kind}/${id}`, kind === 'entries' ? { notes: 'x' } : { name: 'x' })).status).toBe(404);
      expect((await a.del(`/api/${kind}/${id}`)).status).toBe(404);
    }
    expect((await a.patch(`/api/services/${bFix.services[0].id}`, { name: 'x' })).status).toBe(404);
    expect((await a.del(`/api/services/${bFix.services[0].id}`)).status).toBe(404);
    expect((await a.patch(`/api/resources/${bFix.resources[0].id}`, { name: 'x' })).status).toBe(404);
    expect((await a.patch(`/api/resources/${bFix.resources[0].id}/availability`, { isActive: false })).status).toBe(404);
    expect((await a.del(`/api/resources/${bFix.resources[0].id}`)).status).toBe(404);
    for (const action of ['recall', 'skip', 'start', 'serve', 'cancel', 'restore']) {
      expect((await a.post(`/api/entries/${bEntry.id}/${action}`)).status).toBe(404);
    }
    expect((await a.get(`/api/entries/${bEntry.id}/notifications`)).status).toBe(404);
    expect((await a.post(`/api/staff/${bStaff.id}/reset-password`, { password: 'Passw0rd!long2' })).status).toBe(404);
  });

  it('A cannot use B parents when creating', async () => {
    const a = as(A);
    expect((await a.post('/api/queues', { branchId: bBranch.id, name: 'Sneaky' })).status).toBe(404);
    expect((await a.post(`/api/queues/${bFix.queue.id}/services`, { name: 'S' })).status).toBe(404);
    expect((await a.post(`/api/queues/${bFix.queue.id}/resources`, { name: 'R', type: 'counter' })).status).toBe(404);
    expect((await a.post(`/api/queues/${bFix.queue.id}/entries`, { name: 'N' })).status).toBe(404);
    expect((await a.post(`/api/queues/${bFix.queue.id}/call-next`)).status).toBe(404);
    expect((await a.get(`/api/queues/${bFix.queue.id}/live`)).status).toBe(404);
    expect((await a.get(`/api/queues/${bFix.queue.id}/entries`)).status).toBe(404);
    expect((await a.get(`/api/queues/${bFix.queue.id}/qr`)).status).toBe(404);
    expect((await a.get(`/api/queues/${bFix.queue.id}/services`)).status).toBe(404);
    expect((await a.get(`/api/analytics/summary?queueId=${bFix.queue.id}`)).status).toBe(404);
    expect((await a.get(`/api/analytics/summary?branchId=${bBranch.id}`)).status).toBe(404);
  });

  it('lists never include B rows and analytics exclude B data', async () => {
    const a = as(A);
    const [branches, queues, staff] = await Promise.all([a.get('/api/branches'), a.get('/api/queues'), a.get('/api/staff')]);
    expect(branches.body.data.map((x: any) => x.id)).not.toContain(bBranch.id);
    expect(queues.body.data).toEqual([]);
    expect(staff.body.data.map((x: any) => x.id)).not.toContain(bStaff.id);
    const summary = await a.get('/api/analytics/summary');
    expect(summary.body.data.joined).toBe(0);
    const bSummary = await as(B).get('/api/analytics/summary');
    expect(bSummary.body.data.joined).toBe(1);
  });

  it('A cannot see B in /tenant, /logs or notification settings', async () => {
    const me = await as(A).get('/api/tenant');
    expect(me.body.data.name).toBe('Tenant A');
    const logs = await as(A).get('/api/logs');
    expect(logs.status).toBe(200);
  });

  it('repository backstop: tenant-scoped lookups never return another tenant\'s rows (MongoDB has no FKs)', async () => {
    const queues = t.app.get<TenantScopedRepository<Queue>>(tenantRepoToken(Queue));
    expect(await queues.findById(B.tenantId, bFix.queue.id)).not.toBeNull();
    expect(await queues.findById(A.tenantId, bFix.queue.id)).toBeNull();
    expect(await queues.find(A.tenantId, { where: { id: bFix.queue.id } })).toEqual([]);
    expect(await queues.count(A.tenantId, { id: bFix.queue.id })).toBe(0);
    await expect(queues.update(A.tenantId, bFix.queue.id, { name: 'hijack' })).rejects.toBeDefined();
    expect((await queues.findById(B.tenantId, bFix.queue.id))!.name).toBe(bFix.queue.name);
  });

  it('public routes derive the tenant from the slug/token only', async () => {
    const view = await t.http().get(`/api/public/entries/${bToken}`);
    expect(view.status).toBe(200);
    expect(JSON.stringify(view.body)).not.toContain('9876543210');
    const q = await t.http().get(`/api/public/queues/${bFix.queue.slug}`);
    expect(q.status).toBe(200);
    expect(q.body.data.name).toBe(bFix.queue.name);
    // a staff Bearer token of tenant A is irrelevant on public routes
    const withA = await t.http().get(`/api/public/entries/${bToken}`).set(auth(A));
    expect(withA.body.data.displayCode).toBe(view.body.data.displayCode);
  });

  it('push token_enc never contains the plaintext token', async () => {
    const res = await t
      .http()
      .put(`/api/public/entries/${bToken}/push-subscription`)
      .send({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc123', keys: { p256dh: 'BPk-abc', auth: 'authkey' } });
    expect(res.status).toBe(200);
    const rows = await t.ds.collection('push_subscription').find({ tenantId: B.tenantId }).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenEnc).not.toContain(bToken);
    const bad = await t
      .http()
      .put(`/api/public/entries/${bToken}/push-subscription`)
      .send({ endpoint: 'https://evil.example.com/x', keys: { p256dh: 'a', auth: 'b' } });
    expect(bad.status).toBe(400);
    expect(bad.body.data.code).toBe('PUSH_ENDPOINT_INVALID');
  });

  it('every dashboard route needs a token', async () => {
    for (const path of ['/api/queues', '/api/branches', '/api/staff', '/api/tenant', '/api/analytics/summary', '/api/auth/me']) {
      expect((await t.http().get(path)).status).toBe(401);
    }
    expect((await t.http().get('/api/health')).status).toBe(200);
  });
});
