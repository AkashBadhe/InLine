import * as webpush from 'web-push';
import { ConsoleChannel } from '../src/notifications/channels/console.channel';
import { NotificationService } from '../src/notifications/notification.service';
import { JobRunnerService } from '../src/jobs/job-runner.service';
import { QueueEvaluationService } from '../src/entries/queue-evaluation.service';
import { auth, bootApp, makeQueue, publicJoin, register, Session, TestApp, unique } from './app';

jest.mock('web-push', () => {
  const actual = jest.requireActual('web-push');
  return { ...actual, setVapidDetails: jest.fn(), sendNotification: jest.fn() };
});

describe('notifications', () => {
  let t: TestApp;
  let s: Session;
  let runner: JobRunnerService;
  let consoleChannel: ConsoleChannel;
  const send = webpush.sendNotification as unknown as jest.Mock;

  beforeAll(async () => {
    const keys = jest.requireActual('web-push').generateVAPIDKeys();
    t = await bootApp({ env: { NOTIFICATION_CONSOLE: 'true', VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey } });
    s = await register(t, unique('Notify'));
    runner = t.app.get(JobRunnerService);
    consoleChannel = t.app.get(ConsoleChannel);
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(() => {
    jest.restoreAllMocks();
    send.mockReset();
  });

  const col = (name: string) => t.ds.collection(name);
  const due = () => col('job').updateMany({ status: 'pending' }, { $set: { runAt: new Date() } });
  const pick = (r: any) => ({ type: r.type, channel: r.channel, sequence: r.sequence, status: r.status, attempts: r.attempts, last_error: r.lastError });
  const notifications = async (tenantId = s.tenantId) =>
    (await col('notification').find({ tenantId }).sort({ createdAt: 1, channel: 1 }).toArray()).map(pick);
  const entryIdsOf = async (queueId: string) => (await col('queue_entry').find({ queueId }, { projection: { _id: 1 } }).toArray()).map((e) => e._id);

  it('a failing-twice-then-ok channel ends sent with attempts=3', async () => {
    const spy = jest
      .spyOn(consoleChannel, 'send')
      .mockResolvedValueOnce({ ok: false, retryable: true, reason: 'temporary' })
      .mockResolvedValueOnce({ ok: false, retryable: true, reason: 'temporary' })
      .mockResolvedValue({ ok: true });
    const f = await makeQueue(t, s, {});
    await publicJoin(t, f.queue.slug);
    for (let i = 0; i < 3; i++) {
      await due();
      await runner.tick();
    }
    const rows = await notifications();
    const joined = rows.find((r: any) => r.type === 'joined' && r.channel === 'console');
    expect(joined).toMatchObject({ status: 'sent', attempts: 3 });
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('an always failing channel ends failed after the last attempt and the job goes dead', async () => {
    jest.spyOn(consoleChannel, 'send').mockResolvedValue({ ok: false, retryable: true, reason: 'down' });
    const f = await makeQueue(t, s, {});
    await publicJoin(t, f.queue.slug);
    for (let i = 0; i < 6; i++) {
      await due();
      await runner.tick();
    }
    const joined = (await notifications()).filter((r: any) => r.type === 'joined').pop();
    expect(joined.status).toBe('failed');
    expect(joined.attempts).toBe(5);
    expect(await col('job').countDocuments({ type: 'notification.deliver', status: 'dead' })).toBeGreaterThan(0);
  });

  it('the same (entry, type, channel, sequence) is sent once', async () => {
    const spy = jest.spyOn(consoleChannel, 'send').mockResolvedValue({ ok: true });
    const f = await makeQueue(t, s, {});
    await publicJoin(t, f.queue.slug);
    await publicJoin(t, f.queue.slug);
    const first = (await t.http().get(`/api/queues/${f.queue.id}/entries`).set(auth(s))).body.data.items[0];
    const entry: any = await col('queue_entry').findOne({ _id: first.id });
    const asEntity = { id: entry._id, tenantId: entry.tenantId, name: entry.name, phone: null, email: null, locale: 'en', displayCode: entry.displayCode };
    const svc = t.app.get(NotificationService);
    await svc.enqueue(undefined, asEntity as any, 'ready', 7);
    await svc.enqueue(undefined, asEntity as any, 'ready', 7);
    await svc.enqueue(undefined, asEntity as any, 'ready', 8); // a recall gets a new sequence
    const rows = await col('notification').find({ entryId: first.id, type: 'ready', channel: 'console' }).toArray();
    expect(rows.map((r: any) => r.sequence).sort()).toEqual([7, 8]);
    await due();
    await runner.tick();
    // ready notifications are stale (entry is waiting): skipped, never sent
    const ready = await col('notification').find({ entryId: first.id, type: 'ready' }).toArray();
    expect(ready.every((r: any) => r.status === 'skipped' && r.lastError === 'stale')).toBe(true);
    void spy;
  });

  it('call-next sends exactly one ready message; a recall sends another; skipping makes pending ones stale', async () => {
    const spy = jest.spyOn(consoleChannel, 'send').mockResolvedValue({ ok: true });
    const f = await makeQueue(t, s, {});
    await publicJoin(t, f.queue.slug);
    const called = (await t.http().post(`/api/queues/${f.queue.id}/call-next`).set(auth(s))).body.data;
    for (let i = 0; i < 3; i++) {
      await due();
      await runner.tick();
    }
    const ready = () => spy.mock.calls.filter(([m]) => m.type === 'ready').length;
    expect(ready()).toBe(1);
    await t.http().post(`/api/entries/${called.id}/recall`).set(auth(s)).expect(200);
    await due();
    await runner.tick();
    expect(ready()).toBe(2);
    // dashboard delivery status
    const status = await t.http().get(`/api/entries/${called.id}/notifications`).set(auth(s));
    expect(status.body.data.filter((n: any) => n.type === 'ready')).toHaveLength(2);

    // skip before delivery: the pending ready is skipped as stale
    spy.mockClear();
    await publicJoin(t, f.queue.slug);
    const second = (await t.http().post(`/api/queues/${f.queue.id}/call-next`).set(auth(s))).body.data;
    await t.http().post(`/api/entries/${second.id}/skip`).set(auth(s)).expect(200);
    await due();
    await runner.tick();
    expect(ready()).toBe(0);
  });

  it('raises the approaching notification once, only for entries that were not near the front at join', async () => {
    const spy = jest.spyOn(consoleChannel, 'send').mockResolvedValue({ ok: true });
    const f = await makeQueue(t, s, { approachingThresholdPositions: 1 }, { resources: 1 });
    await publicJoin(t, f.queue.slug, { name: 'A' });
    await publicJoin(t, f.queue.slug, { name: 'B' });
    await publicJoin(t, f.queue.slug, { name: 'C' });
    await t.http().post(`/api/queues/${f.queue.id}/call-next`).set(auth(s)).expect(200); // A is called, B moves to position 1
    const evaluation = t.app.get(QueueEvaluationService);
    await evaluation.evaluate(s.tenantId, f.queue.id);
    await evaluation.evaluate(s.tenantId, f.queue.id);
    const approaching = await col('notification').find({ type: 'approaching', entryId: { $in: await entryIdsOf(f.queue.id) } }).toArray();
    const names = await Promise.all(approaching.map(async (n: any) => (await col('queue_entry').findOne({ _id: n.entryId }))!.name));
    expect(names).toEqual(['B']);
    for (let i = 0; i < 4; i++) {
      await due();
      await runner.tick();
    }
    expect(spy.mock.calls.filter(([m]) => m.type === 'approaching')).toHaveLength(1);
  });

  it('tenant settings disable types and channels; unknown channels are rejected', async () => {
    const s2 = await register(t, unique('Settings'));
    const bad = await t.http().put('/api/tenant/notification-settings').set(auth(s2)).send({ enabledTypes: ['ready'], enabledChannels: ['sms'] });
    expect(bad.status).toBe(400);
    expect(bad.body.data.code).toBe('CHANNEL_UNKNOWN');
    const ok = await t.http().put('/api/tenant/notification-settings').set(auth(s2)).send({ enabledTypes: ['ready'], enabledChannels: ['console'] });
    expect(ok.body.data).toEqual({ enabledTypes: ['ready'], enabledChannels: ['console'] });
    const f = await makeQueue(t, s2, {});
    await publicJoin(t, f.queue.slug);
    expect(await notifications(s2.tenantId)).toEqual([]); // `joined` is switched off
  });

  it('web push: a 410 removes the subscription and fails the notification; a 201 marks it sent', async () => {
    const f = await makeQueue(t, s, {});
    const joined = await publicJoin(t, f.queue.slug);
    const token = joined.body.data.entryToken;
    const sub = (endpoint: string) => ({ endpoint, keys: { p256dh: 'BPk-key', auth: 'authsecret' } });

    send.mockRejectedValueOnce(Object.assign(new Error('gone'), { statusCode: 410 }));
    await t.http().put(`/api/public/entries/${token}/push-subscription`).send(sub('https://fcm.googleapis.com/fcm/send/one')).expect(200);
    for (let i = 0; i < 3; i++) {
      await due();
      await runner.tick();
    }
    const wp: any = await col('notification').findOne({ channel: 'web-push', entryId: { $in: await entryIdsOf(f.queue.id) } });
    expect(wp).toMatchObject({ status: 'failed', lastError: 'subscription_gone' });
    expect(await col('push_subscription').countDocuments({ tenantId: s.tenantId, endpoint: /\/one$/ })).toBe(0);

    send.mockResolvedValue({ statusCode: 201 });
    const called = (await t.http().post(`/api/queues/${f.queue.id}/call-next`).set(auth(s))).body.data;
    await t.http().put(`/api/public/entries/${token}/push-subscription`).send(sub('https://updates.push.services.mozilla.com/wpush/v2/two')).expect(200);
    for (let i = 0; i < 4; i++) {
      await due();
      await runner.tick();
    }
    const ready: any = await col('notification').findOne({ channel: 'web-push', type: 'ready', entryId: called.id });
    expect(ready.status).toBe('sent');
    const [, payload] = send.mock.calls[send.mock.calls.length - 1];
    const body = JSON.parse(payload);
    expect(body.notification.data.onActionClick.default.url).toContain(`/t/${token}`);
    expect(body.notification.requireInteraction).toBe(true);
  });

  it('keeps at most 3 subscriptions per entry, replacing the oldest', async () => {
    const f = await makeQueue(t, s, {});
    const token = (await publicJoin(t, f.queue.slug)).body.data.entryToken;
    for (const n of [1, 2, 3, 4]) {
      await t
        .http()
        .put(`/api/public/entries/${token}/push-subscription`)
        .send({ endpoint: `https://fcm.googleapis.com/fcm/send/sub${n}`, keys: { p256dh: 'k', auth: 'a' } })
        .expect(200);
    }
    const rows = await col('push_subscription').find({ entryId: { $in: await entryIdsOf(f.queue.id) } }).toArray();
    expect(rows.map((r: any) => r.endpoint).sort()).toEqual(['https://fcm.googleapis.com/fcm/send/sub2', 'https://fcm.googleapis.com/fcm/send/sub3', 'https://fcm.googleapis.com/fcm/send/sub4']);
    await t.http().delete(`/api/public/entries/${token}/push-subscription`).expect(200);
    // scoped to this test's entry: earlier tests in this file leave subscriptions on other entries
    expect(await col('push_subscription').countDocuments({ tenantId: s.tenantId, entryId: { $in: await entryIdsOf(f.queue.id) } })).toBe(0);
  });

  it('public vapid-key and locales endpoints', async () => {
    const v = await t.http().get('/api/public/vapid-key');
    expect(v.status).toBe(200);
    expect(v.body.data.publicKey).toBeTruthy();
    const l = await t.http().get('/api/public/locales');
    expect(l.body.data).toEqual({ supportedLocales: ['en'], defaultLocale: 'en' });
  });

  it('per-entry manifest points at the web app (absolute URLs), so a home-screen launch opens the entry', async () => {
    const f = await makeQueue(t, s, {});
    const token = (await publicJoin(t, f.queue.slug)).body.data.entryToken;
    const res = await t.http().get(`/api/public/entries/${token}/manifest.webmanifest`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/manifest+json');
    expect(res.headers['access-control-allow-origin']).toBeDefined();
    const m = JSON.parse(res.text ?? Buffer.from(res.body).toString());
    const web = process.env.PUBLIC_WEB_URL!.replace(/\/+$/, '');
    expect(m.start_url).toBe(`${web}/t/${token}`);
    expect(m.scope).toBe(`${web}/`);
    expect(m.icons.every((i: any) => i.src.startsWith(`${web}/assets/icons/`))).toBe(true);
    expect((await t.http().get('/api/public/entries/not-a-real-token/manifest.webmanifest')).status).toBe(404);
  });
});
