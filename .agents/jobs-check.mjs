// Background jobs on MongoDB: notification delivery and the no-show timer.
const API = `${process.env.API_ORIGIN || 'http://localhost:3100'}/api`;
const out = [];
const ok = (n, c, x = '') => out.push(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(method, path, body, token) {
  const res = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json, data: json.data };
}
try {
  const stamp = Date.now();
  const reg = await call('POST', '/auth/register', { businessName: `Jobs ${stamp}`, ownerName: 'J', email: `jobs${stamp}@example.com`, password: 'JobsPass123!' });
  const token = reg.data.accessToken;
  const br = await call('GET', '/branches', null, token);
  const q = await call('POST', '/queues', { branchId: br.data[0].id, name: 'Timers', ticketPrefix: 'J', noShowGraceSeconds: 30 }, token);
  ok('queue with 30 s no-show grace', q.status === 201, `${q.status} ${JSON.stringify(q.body.message ?? '')}`);

  const j = await call('POST', `/public/queues/${q.data.slug}/entries`, { name: 'Timer Tina', clientRequestId: crypto.randomUUID() });
  const entries = await call('GET', `/queues/${q.data.id}/entries`, null, token);
  const entryId = entries.data.items[0].id;

  // 'joined' notification is delivered by a background job within a few poll cycles (2 s)
  let notes = [];
  for (let i = 0; i < 10; i++) {
    await wait(1000);
    notes = (await call('GET', `/entries/${entryId}/notifications`, null, token)).data ?? [];
    if (notes.some((n) => n.type === 'joined' && n.status !== 'pending')) break;
  }
  ok('joined notification processed by the job queue', notes.some((n) => n.type === 'joined' && ['sent', 'skipped', 'failed'].includes(n.status)), JSON.stringify(notes.map((n) => `${n.type}/${n.channel}/${n.status}`)));

  const called = await call('POST', `/queues/${q.data.id}/call-next`, {}, token);
  ok('called', called.data?.status === 'called', `deadline ${called.data?.noShowDeadlineAt}`);

  // wait past the 30 s grace: the queue.noshow job must move the entry to no_show
  let status = 'called';
  for (let i = 0; i < 25 && status === 'called'; i++) {
    await wait(2000);
    status = (await call('GET', `/public/entries/${j.data.entryToken}`)).data?.status;
  }
  ok('no-show timer fired (status no_show)', status === 'no_show', status);
  const sum = await call('GET', `/analytics/summary?queueId=${q.data.id}`, null, token);
  ok('analytics counts the no-show', sum.data?.noShows === 1, JSON.stringify(sum.data));
} catch (e) {
  out.push(`ERROR ${e.message}`);
} finally {
  console.log(out.join('\n'));
}
