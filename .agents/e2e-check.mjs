// One-off end-to-end check of the flow the new web pages use. Run: node .agents/e2e-check.mjs
import { createRequire } from 'module';
const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { io } = require('socket.io-client');

const ORIGIN = process.env.API_ORIGIN || 'http://localhost:3000';
const API = `${ORIGIN}/api`;
const results = [];
const ok = (name, cond, extra = '') => {
  results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!cond) throw new Error(`failed: ${name} ${extra}`);
};

async function call(method, path, body, token) {
  const res = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json, data: json.data };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  const stamp = Date.now();
  const reg = await call('POST', '/auth/register', {
    businessName: `InLine Check ${stamp}`,
    ownerName: 'Checker',
    email: `check${stamp}@example.com`,
    password: 'CheckPass123!',
    timezone: 'Asia/Kolkata',
  });
  ok('register business (email sign-up with new fields)', reg.status === 201, `status ${reg.status} ${reg.body.message ?? ''}`);
  const token = reg.data.accessToken;

  const branches = await call('GET', '/branches', null, token);
  ok('default branch exists', branches.data?.length >= 1);

  const q = await call('POST', '/queues', {
    branchId: branches.data[0].id, name: 'Walk-ins', ticketPrefix: 'S', defaultServiceMinutes: 15,
    phoneMode: 'optional', askPartySize: false, askService: true,
  }, token);
  ok('create queue', q.status === 201, `status ${q.status} ${JSON.stringify(q.body.message ?? '')}`);
  const queueId = q.data.id;
  const slug = q.data.slug;

  const svc = await call('POST', `/queues/${queueId}/services`, { name: 'Haircut', durationMinutes: 30 }, token);
  ok('add service', svc.status === 201);

  const link = await call('GET', `/queues/${queueId}/link`, null, token);
  ok('join link points at /q/:slug', link.data?.url?.endsWith(`/q/${slug}`), link.data?.url);

  const pub = await call('GET', `/public/queues/${slug}`);
  ok('public queue summary', pub.status === 200 && pub.data.state === 'open' && pub.data.services.length === 1, `state ${pub.data?.state}`);

  const noSvc = await call('POST', `/public/queues/${slug}/entries`, { name: 'NoService', clientRequestId: crypto.randomUUID() });
  ok('join without service is rejected when queue asks for one', noSvc.status === 400 && noSvc.body.data?.code === 'SERVICE_REQUIRED');
  const sid = svc.data.id;

  // customer 1: name only (no phone)
  const j1 = await call('POST', `/public/queues/${slug}/entries`, { name: 'Asha', serviceId: svc.data.id, clientRequestId: crypto.randomUUID() });
  ok('join with name only', j1.status === 201 && j1.data.displayCode && j1.data.position === 1, `${j1.data?.displayCode} pos ${j1.data?.position}`);
  // customer 2: with phone
  const j2 = await call('POST', `/public/queues/${slug}/entries`, { name: 'Ravi', phone: '9876543210', serviceId: sid, clientRequestId: crypto.randomUUID() });
  ok('join with phone', j2.status === 201 && j2.data.position === 2, `status ${j2.status} ${JSON.stringify(j2.body).slice(0, 300)}`);

  const v2 = await call('GET', `/public/entries/${j2.data.entryToken}`);
  ok('status page data for customer 2', v2.data?.status === 'waiting' && v2.data.position === 2 && v2.data.waitingAhead === 1);

  // live socket for customer 2 + staff socket
  const custUpdates = [];
  const staffSnaps = [];
  const cust = io(`${ORIGIN}/ws`, { auth: { entryToken: j2.data.entryToken }, transports: ['websocket'] });
  cust.on('entry:update', (u) => custUpdates.push(u));
  const staff = io(`${ORIGIN}/ws`, { auth: { accessToken: token }, transports: ['websocket'] });
  staff.on('queue:snapshot', (s) => staffSnaps.push(s));
  await new Promise((res, rej) => { let n = 0; const done = () => ++n === 2 && res(); cust.on('connect', done); staff.on('connect', done); setTimeout(() => rej(new Error('socket connect timeout')), 8000); });
  ok('customer + staff sockets connect', true);
  const sub = await staff.emitWithAck('queue:subscribe', { queueId });
  ok('staff subscribes to queue room', sub?.ok === true);

  const live = await call('GET', `/queues/${queueId}/live`, null, token);
  ok('live board snapshot', live.data?.waiting?.length === 2 && live.data.waiting[0].name === 'Asha');

  // staff calls next -> Asha called; Ravi moves to position 1 live
  const c1 = await call('POST', `/queues/${queueId}/call-next`, {}, token);
  ok('call next', c1.status === 200 && c1.data.status === 'called', c1.data?.displayCode);
  await wait(1500);
  ok('staff board got a live snapshot', staffSnaps.some((s) => s.called.length === 1 && s.waiting.length === 1));
  ok('customer 2 got live position update', custUpdates.some((u) => u.position === 1 && u.nowServing === j1.data.displayCode), JSON.stringify(custUpdates.at(-1) ?? {}));

  // serve Asha, call Ravi -> Ravi's page sees 'called'
  ok('mark served', (await call('POST', `/entries/${c1.data.id}/serve`, {}, token)).status === 200);
  const c2 = await call('POST', `/queues/${queueId}/call-next`, {}, token);
  ok('call next (customer 2)', c2.data?.id && c2.data.status === 'called');
  await wait(1500);
  ok('customer 2 got "called" live', custUpdates.some((u) => u.status === 'called'));
  ok('start + serve customer 2', (await call('POST', `/entries/${c2.data.id}/start`, {}, token)).status === 200 && (await call('POST', `/entries/${c2.data.id}/serve`, {}, token)).status === 200);
  await wait(1000);
  ok('customer 2 got "served" live', custUpdates.some((u) => u.status === 'served'));

  // staff-added customer, then customer cancels + deletes own data
  const add = await call('POST', `/queues/${queueId}/entries`, { name: 'Walk-in Guest', serviceId: sid }, token);
  ok('staff adds customer manually', add.status === 201 && add.data.entryUrl?.includes('/t/'));
  const tok3 = add.data.entryUrl.split('/t/')[1];
  ok('customer cancels own entry', (await call('POST', `/public/entries/${tok3}/cancel`)).data?.cancelled === true);
  const del = await call('DELETE', `/public/entries/${tok3}`);
  ok('customer deletes own data', del.status === 200);
  ok('deleted token is gone', (await call('GET', `/public/entries/${tok3}`)).status === 404);

  // skip + restore path
  const j4 = await call('POST', `/public/queues/${slug}/entries`, { name: 'Late Larry', serviceId: sid, clientRequestId: crypto.randomUUID() });
  const c4 = await call('POST', `/queues/${queueId}/call-next`, {}, token);
  ok('skip a called customer', (await call('POST', `/entries/${c4.data.id}/skip`, {}, token)).data?.status === 'skipped');
  const hist = await call('GET', `/queues/${queueId}/entries?status=skipped,no_show&limit=20`, null, token);
  ok('skipped list (board "missed" panel)', hist.data?.items?.some((e) => e.id === c4.data.id));
  ok('restore skipped customer', (await call('POST', `/entries/${c4.data.id}/restore`, { placement: 'original' }, token)).data?.status === 'waiting');
  ok('j4 token still valid', (await call('GET', `/public/entries/${j4.data.entryToken}`)).data?.status === 'waiting');

  // pause joining
  await call('PATCH', `/queues/${queueId}`, { acceptingJoins: false }, token);
  ok('paused queue shows state=paused publicly', (await call('GET', `/public/queues/${slug}`)).data?.state === 'paused');
  await call('PATCH', `/queues/${queueId}`, { acceptingJoins: true }, token);

  const qr = await fetch(`${API}/queues/${queueId}/qr?format=png&size=256`, { headers: { Authorization: `Bearer ${token}` } });
  ok('QR image', qr.status === 200 && qr.headers.get('content-type') === 'image/png');

  const sum = await call('GET', `/analytics/summary`, null, token);
  ok('analytics reflects served customers', sum.status === 200, JSON.stringify(sum.data).slice(0, 200));

  cust.disconnect();
  staff.disconnect();
  results.push(`\nqueue slug for manual testing: ${slug}`);
} catch (e) {
  results.push(`ERROR ${e.message}`);
} finally {
  console.log(results.join('\n'));
  process.exit(0);
}
