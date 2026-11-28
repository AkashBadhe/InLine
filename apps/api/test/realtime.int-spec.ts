import { AddressInfo } from 'net';
import { io, Socket } from 'socket.io-client';
import { auth, bootApp, makeQueue, publicJoin, register, Session, TestApp, unique } from './app';

describe('realtime gateway', () => {
  let t: TestApp;
  let A: Session;
  let B: Session;
  let url: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    t = await bootApp({ listen: true });
    url = `http://localhost:${(t.app.getHttpServer().address() as AddressInfo).port}/ws`;
    A = await register(t, unique('WsA'));
    B = await register(t, unique('WsB'));
  });
  afterAll(async () => {
    sockets.forEach((s) => s.close());
    await t.close();
  });

  const connect = (authPayload: Record<string, string>) =>
    new Promise<Socket>((resolve, reject) => {
      const s = io(url, { auth: authPayload, transports: ['websocket'], reconnection: false, forceNew: true });
      sockets.push(s);
      s.on('connect', () => resolve(s));
      s.on('connect_error', (e) => reject(e));
    });
  const emitAck = (s: Socket, ev: string, body: any) => new Promise<any>((resolve) => s.emit(ev, body, resolve));
  const nextEvent = <T = any>(s: Socket, ev: string, pred: (p: T) => boolean = () => true, ms = 5000) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${ev}`)), ms);
      const handler = (p: T) => {
        if (pred(p)) {
          clearTimeout(timer);
          s.off(ev, handler);
          resolve(p);
        }
      };
      s.on(ev, handler);
    });

  it('rejects missing, invalid and unknown credentials with connect_error unauthorized', async () => {
    await expect(connect({})).rejects.toMatchObject({ message: 'unauthorized' });
    await expect(connect({ accessToken: 'not.a.jwt' })).rejects.toMatchObject({ message: 'unauthorized' });
    await expect(connect({ entryToken: 'x'.repeat(43) })).rejects.toMatchObject({ message: 'unauthorized' });
  });

  it('a staff socket of tenant A cannot subscribe to a queue of tenant B (NOT_FOUND)', async () => {
    const fa = await makeQueue(t, A, {});
    const fb = await makeQueue(t, B, {});
    const sa = await connect({ accessToken: A.token });
    expect(await emitAck(sa, 'queue:subscribe', { queueId: fb.queue.id })).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(await emitAck(sa, 'queue:subscribe', { queueId: 'not-a-uuid' })).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(await emitAck(sa, 'queue:subscribe', { queueId: fa.queue.id })).toEqual({ ok: true });
    // nothing from B's queue ever arrives on A's socket
    const seen: any[] = [];
    sa.on('queue:snapshot', (p) => seen.push(p));
    await publicJoin(t, fb.queue.slug);
    await new Promise((r) => setTimeout(r, 500));
    expect(seen).toEqual([]);
  });

  it('staff socket receives a snapshot when someone joins', async () => {
    const f = await makeQueue(t, A, {});
    const sa = await connect({ accessToken: A.token });
    await emitAck(sa, 'queue:subscribe', { queueId: f.queue.id });
    const pending = nextEvent(sa, 'queue:snapshot', (p: any) => p.queue.id === f.queue.id && p.waiting.length === 1);
    await publicJoin(t, f.queue.slug, { name: 'Live Person' });
    const snap = await pending;
    expect(snap.waiting[0]).toMatchObject({ name: 'Live Person', position: 1 });
    expect(snap.stats.waitingCount).toBe(1);
  });

  it('customer socket gets entry:update after a call and after a cancel; position drops within 2 seconds', async () => {
    const f = await makeQueue(t, A, {}, { resources: 1 });
    const e1 = (await publicJoin(t, f.queue.slug, { name: 'First' })).body.data;
    const e2 = (await publicJoin(t, f.queue.slug, { name: 'Second' })).body.data;
    const c2 = await connect({ entryToken: e2.entryToken });

    // customer sockets cannot subscribe to queues
    expect(await emitAck(c2, 'queue:subscribe', { queueId: f.queue.id })).toEqual({ ok: false, code: 'FORBIDDEN' });

    const moved = nextEvent(c2, 'entry:update', (p: any) => p.position === 1, 2000);
    await t.http().post(`/api/public/entries/${e1.entryToken}/cancel`).expect(200);
    expect((await moved).status).toBe('waiting');

    const called = nextEvent(c2, 'entry:update', (p: any) => p.status === 'called');
    await t.http().post(`/api/queues/${f.queue.id}/call-next`).set(auth(A)).send({ resourceId: f.resources[0].id }).expect(200);
    const upd = await called;
    expect(upd.resourceName).toBe('Counter 1');
    expect(upd.graceDeadlineAt).toBeTruthy();
    expect(upd.queueState).toBe('open');
  });

  it('anonymising an entry sends status deleted and disconnects the customer socket', async () => {
    const f = await makeQueue(t, A, {});
    const e = (await publicJoin(t, f.queue.slug)).body.data;
    const c = await connect({ entryToken: e.entryToken });
    const deleted = nextEvent(c, 'entry:update', (p: any) => p.status === 'deleted');
    const closed = new Promise<void>((r) => c.on('disconnect', () => r()));
    await t.http().delete(`/api/public/entries/${e.entryToken}`).expect(200);
    await deleted;
    await closed;
    await expect(connect({ entryToken: e.entryToken })).rejects.toMatchObject({ message: 'unauthorized' });
  });
});
