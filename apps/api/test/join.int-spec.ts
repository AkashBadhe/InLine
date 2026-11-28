import { auth, bootApp, makeQueue, publicJoin, register, Session, TestApp, unique } from './app';
import { randomUUID } from 'crypto';

describe('join', () => {
  let t: TestApp;
  let s: Session;
  beforeAll(async () => {
    t = await bootApp();
    s = await register(t, unique('Join'));
  });
  afterAll(async () => {
    await t.close();
  });

  it('a repeated clientRequestId returns 409 ALREADY_JOINED, even when the queue has since become full', async () => {
    const f = await makeQueue(t, s, { maxWaiting: 1 });
    const id = randomUUID();
    expect((await publicJoin(t, f.queue.slug, { clientRequestId: id })).status).toBe(201);
    const again = await publicJoin(t, f.queue.slug, { clientRequestId: id });
    expect(again.status).toBe(409);
    expect(again.body.data.code).toBe('ALREADY_JOINED');
    expect(again.body.data.entryToken).toBeUndefined();
    const full = await publicJoin(t, f.queue.slug);
    expect(full.status).toBe(409);
    expect(full.body.data.code).toBe('QUEUE_FULL');
  });

  it('two joins with the same phone both succeed; the staff add flags a possible duplicate', async () => {
    const f = await makeQueue(t, s, {});
    expect((await publicJoin(t, f.queue.slug, { phone: '9000000001' })).status).toBe(201);
    expect((await publicJoin(t, f.queue.slug, { phone: '9000000001' })).status).toBe(201);
    const staff = await t.http().post(`/api/queues/${f.queue.id}/entries`).set(auth(s)).send({ name: 'Walk-in', phone: '+919000000001' });
    expect(staff.status).toBe(201);
    expect(staff.body.data.possibleDuplicate).toBe(true);
    expect(staff.body.data.entryToken).toHaveLength(43);
    expect(staff.body.data.entryUrl).toContain('/t/');
    const other = await t.http().post(`/api/queues/${f.queue.id}/entries`).set(auth(s)).send({ name: 'Other', phone: '+919000000002' });
    expect(other.body.data.possibleDuplicate).toBe(false);
    // exact phone search
    const found = await t.http().get(`/api/queues/${f.queue.id}/entries?search=9000000001`).set(auth(s));
    expect(found.body.data.total).toBe(3);
    const byName = await t.http().get(`/api/queues/${f.queue.id}/entries?search=walk`).set(auth(s));
    expect(byName.body.data.total).toBe(1);
    const wildcard = await t.http().get(`/api/queues/${f.queue.id}/entries?search=${encodeURIComponent('%')}`).set(auth(s));
    expect(wildcard.body.data.total).toBe(0);
  });

  it('validates name, phone mode, service and party size per queue configuration', async () => {
    const strict = await makeQueue(t, s, { phoneMode: 'required', askService: true, askPartySize: true, maxPartySize: 4, emailMode: 'hidden' }, { services: [{ name: 'Cut' }] });
    const svc = strict.services[0].id;
    const ok = { name: 'Valid', phone: '9876543210', serviceId: svc, partySize: 2, email: 'x@example.com' };
    expect((await publicJoin(t, strict.queue.slug, { ...ok, phone: undefined })).body.data.code).toBe('PHONE_REQUIRED');
    expect((await publicJoin(t, strict.queue.slug, { ...ok, phone: '12' })).body.data.code).toBe('PHONE_INVALID');
    expect((await publicJoin(t, strict.queue.slug, { ...ok, serviceId: undefined })).body.data.code).toBe('SERVICE_REQUIRED');
    expect((await publicJoin(t, strict.queue.slug, { ...ok, serviceId: randomUUID() })).status).toBe(404);
    expect((await publicJoin(t, strict.queue.slug, { ...ok, partySize: 9 })).status).toBe(400);
    expect((await publicJoin(t, strict.queue.slug, { ...ok, name: '   ' })).status).toBe(400);
    expect((await publicJoin(t, strict.queue.slug, { ...ok, locale: 'xx' })).body.data.code).toBe('LOCALE_UNSUPPORTED');
    const joined = await publicJoin(t, strict.queue.slug, ok);
    expect(joined.status).toBe(201);
    const row = (await t.ds.query(`SELECT email, party_size FROM queue_entry WHERE tenant_id = $1`, [s.tenantId])).find((r: any) => r.party_size === 2);
    expect(row.email).toBeNull(); // emailMode hidden: not stored

    const hidden = await makeQueue(t, s, { phoneMode: 'hidden' });
    const h = await publicJoin(t, hidden.queue.slug, { phone: '9876543210' });
    expect(h.status).toBe(201);
    const stored = await t.ds.query(`SELECT phone FROM queue_entry WHERE queue_id = $1`, [hidden.queue.id]);
    expect(stored[0].phone).toBeNull();
  });

  it('customer view contains only the requester\'s own data', async () => {
    const f = await makeQueue(t, s, {});
    await publicJoin(t, f.queue.slug, { name: 'Other Person', phone: '9111111111' });
    const mine = await publicJoin(t, f.queue.slug, { name: 'Me Myself' });
    const view = await t.http().get(`/api/public/entries/${mine.body.data.entryToken}`);
    const text = JSON.stringify(view.body);
    expect(text).not.toContain('Other Person');
    expect(text).not.toContain('9111111111');
    expect(view.body.data.name).toBe('Me Myself');
    expect(view.body.data.position).toBe(2);
    expect(view.body.data.canCancel).toBe(true);
    expect((await t.http().get(`/api/public/entries/${'x'.repeat(43)}`)).status).toBe(404);
    expect((await t.http().get('/api/public/entries/short')).status).toBe(404);
  });

  it('daily ticket counter and per-queue numbering', async () => {
    const f = await makeQueue(t, s, { name: 'Alpha' });
    const g = await makeQueue(t, s, { name: 'Alpine' });
    const a1 = await publicJoin(t, f.queue.slug);
    const a2 = await publicJoin(t, f.queue.slug);
    const g1 = await publicJoin(t, g.queue.slug);
    expect(a1.body.data.displayCode.endsWith('-001')).toBe(true);
    expect(a2.body.data.displayCode.endsWith('-002')).toBe(true);
    expect(g1.body.data.displayCode.endsWith('-001')).toBe(true);
    expect(f.queue.ticketPrefix).not.toBe(g.queue.ticketPrefix);
  });
});
