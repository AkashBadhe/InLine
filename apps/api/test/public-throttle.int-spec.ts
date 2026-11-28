import { bootApp, makeQueue, publicJoin, register, TestApp, unique } from './app';

describe('public throttling', () => {
  let t: TestApp;
  let slug: string;
  const tokens: string[] = [];

  beforeAll(async () => {
    t = await bootApp();
    const s = await register(t, unique('Throttle'));
    process.env.THROTTLE_RELAX = 'false'; // real limits from here on (resolved per request)
    slug = (await makeQueue(t, s, {})).queue.slug;
  });
  afterAll(async () => {
    process.env.THROTTLE_RELAX = 'true';
    await t.close();
  });

  it('30 distinct tokens polling at 6 requests per minute from one IP never receive 429', async () => {
    for (let i = 0; i < 30; i++) {
      const r = await publicJoin(t, slug);
      expect(r.status).toBe(201);
      tokens.push(r.body.data.entryToken);
    }
    for (let round = 0; round < 6; round++) {
      const statuses = await Promise.all(tokens.map((tok) => t.http().get(`/api/public/entries/${tok}`).then((r) => r.status)));
      expect(statuses.every((s) => s === 200)).toBe(true);
    }
  });

  it('one token above 60 requests per minute is throttled (per token, not per IP)', async () => {
    const tok = tokens[0];
    const statuses: number[] = [];
    for (let i = 0; i < 70; i++) statuses.push((await t.http().patch(`/api/public/entries/${tok}`).send({ locale: 'en' })).status);
    expect(statuses.slice(0, 60).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(60).every((s) => s === 429)).toBe(true);
    // another token is unaffected
    expect((await t.http().get(`/api/public/entries/${tokens[1]}`)).status).toBe(200);
  });

  it('cancel / delete are limited to 10 per minute per token', async () => {
    const tok = tokens[2];
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await t.http().post(`/api/public/entries/${tok}/cancel`)).status);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(2);
  });

  it('join allows 60 per minute per IP and then answers 429', async () => {
    let ok = 0;
    let first429 = -1;
    for (let i = 0; i < 40; i++) {
      const r = await publicJoin(t, slug);
      if (r.status === 201) ok++;
      else if (r.status === 429 && first429 < 0) first429 = i;
    }
    expect(ok).toBe(30); // 30 joins were used by the first test
    expect(first429).toBe(30);
  });

  it('login is limited per IP', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      codes.push((await t.http().post('/api/auth/login').send({ email: 'nobody@example.com', password: 'whatever12345' })).status);
    }
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
  });
});
