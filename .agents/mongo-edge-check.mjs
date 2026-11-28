// Edge cases that depend on the database layer (transactions, unique indexes, collation).
const ORIGIN = process.env.API_ORIGIN || 'http://localhost:3100';
const API = `${ORIGIN}/api`;
const out = [];
const ok = (name, cond, extra = '') => out.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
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
  const email = `Edge${stamp}@Example.com`;
  const reg = await call('POST', '/auth/register', { businessName: `Edge ${stamp}`, ownerName: 'E', email, password: 'EdgePass123!' });
  ok('register', reg.status === 201);
  const token = reg.data.accessToken;

  const dup = await call('POST', '/auth/register', { businessName: `Edge2 ${stamp}`, ownerName: 'E', email: email.toLowerCase(), password: 'EdgePass123!' });
  ok('duplicate email (different case) -> 409 EMAIL_TAKEN', dup.status === 409 && dup.body.data?.code === 'EMAIL_TAKEN', `${dup.status} ${dup.body.data?.code}`);

  const login = await call('POST', '/auth/login', { email: email.toUpperCase(), password: 'EdgePass123!' });
  ok('login is case-insensitive on email', login.status === 200);

  const branches = await call('GET', '/branches', null, token);
  const q = await call('POST', '/queues', { branchId: branches.data[0].id, name: 'Rush', ticketPrefix: 'R' }, token);
  ok('create queue', q.status === 201);
  const q2 = await call('POST', '/queues', { branchId: branches.data[0].id, name: 'Rush 2', ticketPrefix: 'R' }, token);
  ok('same active prefix in branch -> 409', q2.status === 409, `${q2.status} ${q2.body.data?.code}`);

  const s1 = await call('POST', `/queues/${q.data.id}/services`, { name: 'Haircut' }, token);
  const s2 = await call('POST', `/queues/${q.data.id}/services`, { name: 'HAIRCUT' }, token);
  ok('service names unique case-insensitively -> 409', s1.status === 201 && s2.status === 409, `${s2.status} ${s2.body.data?.code}`);
  const r1 = await call('POST', `/queues/${q.data.id}/resources`, { name: 'Counter 1', type: 'counter' }, token);
  const r2 = await call('POST', `/queues/${q.data.id}/resources`, { name: 'counter 1', type: 'counter' }, token);
  ok('resource names unique case-insensitively -> 409', r1.status === 201 && r2.status === 409, `${r2.status}`);

  // 15 customers join at the same moment: numbers must be unique and gap-free
  const joins = await Promise.all(
    Array.from({ length: 15 }, (_, i) => call('POST', `/public/queues/${q.data.slug}/entries`, { name: `C${i}`, clientRequestId: crypto.randomUUID() })),
  );
  const codes = joins.map((j) => j.data?.displayCode).filter(Boolean);
  const statuses = joins.map((j) => j.status);
  ok('15 concurrent joins all succeed', statuses.every((s) => s === 201), statuses.join(','));
  ok('ticket numbers unique', new Set(codes).size === codes.length, codes.sort().join(' '));
  const positions = joins.map((j) => j.data?.position).sort((a, b) => a - b);
  ok('positions 1..15 without duplicates', positions.join(',') === Array.from({ length: 15 }, (_, i) => i + 1).join(','), positions.join(','));

  // idempotent retry with the same clientRequestId
  const rid = crypto.randomUUID();
  const a = await call('POST', `/public/queues/${q.data.slug}/entries`, { name: 'Retry', clientRequestId: rid });
  const b = await call('POST', `/public/queues/${q.data.slug}/entries`, { name: 'Retry', clientRequestId: rid });
  ok('repeated clientRequestId -> 409 ALREADY_JOINED (no second entry)', a.status === 201 && b.status === 409 && b.body.data?.code === 'ALREADY_JOINED', `${b.status} ${b.body.data?.code}`);

  // concurrent call-next: each called entry is distinct
  const calls = await Promise.all(Array.from({ length: 5 }, () => call('POST', `/queues/${q.data.id}/call-next`, {}, token)));
  const called = calls.filter((c) => c.status === 200).map((c) => c.data.displayCode);
  ok('5 concurrent call-next pick 5 different customers', new Set(called).size === called.length && called.length === 5, `${called.join(' ')} [${calls.map((c) => c.status).join(',')}]`);

  // history search (regex) and date filter
  const hist = await call('GET', `/queues/${q.data.id}/entries?search=c1&limit=50`, null, token);
  ok('history search is case-insensitive substring', hist.status === 200 && hist.data.items.length >= 1 && hist.data.items.every((e) => /c1/i.test(e.name) || /c1/i.test(e.displayCode)), `${hist.data?.items?.length}`);
  const today = new Date().toISOString().slice(0, 10);
  const range = await call('GET', `/queues/${q.data.id}/entries?from=${today}&to=${today}&limit=200`, null, token);
  ok('history date range (tenant timezone) returns today', range.status === 200 && range.data.total >= 16, `${range.data?.total}`);

  const hourly = await call('GET', '/analytics/hourly', null, token);
  ok('analytics hourly has 24 buckets and a peak', hourly.status === 200 && hourly.data.buckets.length === 24 && hourly.data.peakHour !== null);
  const daily = await call('GET', '/analytics/daily', null, token);
  ok('analytics daily', daily.status === 200 && daily.data.days.length >= 1, JSON.stringify(daily.data?.days));

  // tenant isolation: another business cannot see this queue
  const other = await call('POST', '/auth/register', { businessName: `Other ${stamp}`, ownerName: 'O', email: `o${stamp}@example.com`, password: 'OtherPass123!' });
  const peek = await call('GET', `/queues/${q.data.id}/live`, null, other.data.accessToken);
  ok('other tenant gets 404 for this queue', peek.status === 404, `${peek.status}`);

  // refresh-token flow (uses a transaction + lock)
  const res = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'EdgePass123!' }) });
  const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0];
  const ref = await fetch(`${API}/auth/refresh`, { method: 'POST', headers: { Cookie: cookie } });
  ok('refresh token rotation', ref.status === 200);
  const reuse = await fetch(`${API}/auth/refresh`, { method: 'POST', headers: { Cookie: cookie } });
  ok('reusing a rotated refresh token is refused', reuse.status === 401, `${reuse.status}`);
} catch (e) {
  out.push(`ERROR ${e.message}`);
} finally {
  console.log(out.join('\n'));
}
