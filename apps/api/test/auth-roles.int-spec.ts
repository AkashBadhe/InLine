import { StaffService } from '../src/user/staff.service';
import { auth, bootApp, makeQueue, register, session, Session, TestApp, unique } from './app';

describe('auth, roles and refresh tokens', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await bootApp();
  });
  afterAll(async () => {
    await t.close();
  });

  const login = async (email: string, password = 'Passw0rd!long') => {
    const res = await t.http().post('/api/auth/login').send({ email, password });
    return { res, s: res.status === 200 ? session(res, email) : null };
  };

  describe('roles', () => {
    let owner: Session;
    let manager: Session;
    let staff: Session;

    beforeAll(async () => {
      owner = await register(t, unique('Roles'));
      for (const [role, email] of [['manager', 'mgr@example.com'], ['staff', 'stf@example.com']] as const) {
        const r = await t.http().post('/api/staff').set(auth(owner)).send({ email: `${unique(role)}${email}`, name: role, password: 'Passw0rd!long', role });
        expect(r.status).toBe(201);
        const l = await login(r.body.data.email);
        if (role === 'manager') manager = l.s;
        else staff = l.s;
      }
    });

    it('staff gets 403 on queue config and staff management; managers can configure queues', async () => {
      const branch = (await t.http().get('/api/branches').set(auth(owner))).body.data[0];
      expect((await t.http().post('/api/queues').set(auth(staff)).send({ branchId: branch.id, name: 'Nope' })).status).toBe(403);
      expect((await t.http().get('/api/staff').set(auth(staff))).status).toBe(403);
      expect((await t.http().post('/api/staff').set(auth(staff)).send({ email: 'x@example.com', name: 'x', password: 'Passw0rd!long', role: 'staff' })).status).toBe(403);
      expect((await t.http().post('/api/queues').set(auth(manager)).send({ branchId: branch.id, name: 'Mgr queue' })).status).toBe(201);
      expect((await t.http().get('/api/logs').set(auth(manager))).status).toBe(403);
      expect((await t.http().get('/api/logs').set(auth(owner))).status).toBe(200);
    });

    it('managers manage only staff-role users; nobody changes their own role or deactivates themselves', async () => {
      const mgrCreatesManager = await t.http().post('/api/staff').set(auth(manager)).send({ email: `${unique('m')}@example.com`, name: 'm', password: 'Passw0rd!long', role: 'manager' });
      expect(mgrCreatesManager.status).toBe(403);
      const mgrCreatesStaff = await t.http().post('/api/staff').set(auth(manager)).send({ email: `${unique('s')}@example.com`, name: 's', password: 'Passw0rd!long', role: 'staff' });
      expect(mgrCreatesStaff.status).toBe(201);
      expect((await t.http().patch(`/api/staff/${owner.user.id}`).set(auth(manager)).send({ name: 'hax' })).status).toBe(403);
      expect((await t.http().patch(`/api/staff/${manager.user.id}`).set(auth(owner)).send({ role: 'staff' })).status).toBe(200);
      // owner cannot demote or deactivate themselves
      expect((await t.http().patch(`/api/staff/${owner.user.id}`).set(auth(owner)).send({ role: 'manager' })).status).toBe(403);
      expect((await t.http().delete(`/api/staff/${owner.user.id}`).set(auth(owner))).status).toBe(403);
    });

    it('rejects weak passwords and duplicate emails; role changes apply on the next request', async () => {
      const weak = await t.http().post('/api/staff').set(auth(owner)).send({ email: `${unique('w')}@example.com`, name: 'w', password: 'short', role: 'staff' });
      expect(weak.status).toBe(400);
      expect(weak.body.data.code).toBe('PASSWORD_WEAK');
      const dup = await t.http().post('/api/staff').set(auth(owner)).send({ email: staff.email.toUpperCase(), name: 'd', password: 'Passw0rd!long', role: 'staff' });
      expect(dup.status).toBe(409);
      expect(dup.body.data.code).toBe('EMAIL_TAKEN');
      // deactivated users are rejected even with a still-valid access token
      await t.http().delete(`/api/staff/${staff.user.id}`).set(auth(owner)).expect(200);
      expect((await t.http().get('/api/auth/me').set(auth(staff))).status).toBe(401);
      const l = await login(staff.email);
      expect(l.res.status).toBe(403);
      expect(l.res.body.data.code).toBe('ACCOUNT_DISABLED');
    });

    it('rejects unknown timezone / locale at registration and the same email twice', async () => {
      const bad = await t.http().post('/api/auth/register').send({ businessName: 'Zed Co', ownerName: 'Z', email: `${unique('z')}@example.com`, password: 'Passw0rd!long', timezone: 'Mars/Base' });
      expect(bad.body.data.code).toBe('TIMEZONE_INVALID');
      const loc = await t.http().post('/api/auth/register').send({ businessName: 'Zed Co', ownerName: 'Z', email: `${unique('z')}@example.com`, password: 'Passw0rd!long', locale: 'xx' });
      expect(loc.body.data.code).toBe('LOCALE_UNSUPPORTED');
      const dup = await t.http().post('/api/auth/register').send({ businessName: 'Another', ownerName: 'O', email: owner.email, password: 'Passw0rd!long' });
      expect(dup.status).toBe(409);
      const tenants = await t.ds.query(`SELECT count(*)::int AS n FROM tenant WHERE name = 'Another'`);
      expect(tenants[0].n).toBe(0); // rolled back: no orphan tenant
    });
  });

  describe('last owner', () => {
    it('cannot be demoted, deactivated or removed (service-level invariant)', async () => {
      const a = await register(t, unique('Last'));
      const staffService = t.app.get(StaffService);
      const second = await t.http().post('/api/staff').set(auth(a)).send({ email: `${unique('o2')}@example.com`, name: 'o2', password: 'Passw0rd!long', role: 'owner' });
      expect(second.status).toBe(201);
      // the second owner demotes the first -> fine, the second is now the last owner
      await t.http().patch(`/api/staff/${a.user.id}`).set(auth(a)).send({ role: 'manager' }).expect(403); // self
      const actorB = { userId: second.body.data.id, tenantId: a.tenantId, role: 'owner' as const, email: second.body.data.email };
      await staffService.update(actorB, a.user.id, { role: 'manager' });
      // a stale "owner" actor tries to act against the last owner
      const stale = { userId: a.user.id, tenantId: a.tenantId, role: 'owner' as const, email: a.email };
      await expect(staffService.update(stale, second.body.data.id, { role: 'manager' })).rejects.toMatchObject({ code: 'LAST_OWNER' });
      await expect(staffService.update(stale, second.body.data.id, { isActive: false })).rejects.toMatchObject({ code: 'LAST_OWNER' });
      await expect(staffService.deactivate(stale, second.body.data.id)).rejects.toMatchObject({ code: 'LAST_OWNER' });
    });
  });

  describe('refresh token rotation', () => {
    let s: Session;
    beforeEach(async () => {
      s = await register(t, unique('Refresh'));
    });
    const refresh = (cookie: string) => t.http().post('/api/auth/refresh').set('Cookie', cookie);
    const cleared = (res: any) => ((res.headers['set-cookie'] as string[]) ?? []).some((c) => c.startsWith('refreshToken=;'));

    it('rotates the cookie and the access token', async () => {
      const r1 = await refresh(s.cookie);
      expect(r1.status).toBe(200);
      const next = session(r1, s.email);
      expect(next.cookie).not.toBe(s.cookie);
      expect((await t.http().get('/api/auth/me').set(auth(next))).status).toBe(200);
      expect((await refresh(next.cookie)).status).toBe(200);
    });

    it('two simultaneous refreshes: one wins, the other gets 401 without clearing; the winner still refreshes', async () => {
      const [x, y] = await Promise.all([refresh(s.cookie), refresh(s.cookie)]);
      const statuses = [x.status, y.status].sort();
      expect(statuses).toEqual([200, 401]);
      const loser = x.status === 401 ? x : y;
      const winner = x.status === 200 ? x : y;
      expect(loser.body.data.code).toBe('INVALID_REFRESH');
      expect(cleared(loser)).toBe(false);
      expect((await refresh(session(winner, s.email).cookie)).status).toBe(200);
    });

    it('reuse after the grace window revokes the whole family and clears the cookie', async () => {
      const r1 = await refresh(s.cookie);
      const next = session(r1, s.email);
      t.clock.advance(11_000);
      const reuse = await refresh(s.cookie);
      expect(reuse.status).toBe(401);
      expect(cleared(reuse)).toBe(true);
      expect((await refresh(next.cookie)).status).toBe(401);
    });

    it('logout works with an expired access token, revokes the row and clears Path=/api/auth', async () => {
      const res = await t.http().post('/api/auth/logout').set('Cookie', s.cookie);
      expect(res.status).toBe(200);
      const header = ((res.headers['set-cookie'] as string[]) ?? []).find((c) => c.startsWith('refreshToken=;'));
      expect(header).toBeDefined();
      expect(header).toContain('Path=/api/auth');
      const rows = await t.ds.query(`SELECT revoked_at FROM refresh_token WHERE tenant_id = $1`, [s.tenantId]);
      expect(rows.every((r: any) => r.revoked_at)).toBe(true);
      // idempotent and tolerant of a missing cookie
      expect((await t.http().post('/api/auth/logout')).status).toBe(200);
      expect((await refresh(s.cookie)).status).toBe(401);
    });

    it('refresh tokens are not accepted as access tokens and are stored hashed', async () => {
      const raw = s.cookie.split('=')[1];
      expect((await t.http().get('/api/auth/me').set('Authorization', `Bearer ${raw}`)).status).toBe(401);
      const rows = await t.ds.query(`SELECT token_hash FROM refresh_token WHERE tenant_id = $1`, [s.tenantId]);
      expect(rows[0].token_hash).toHaveLength(64);
      expect(rows[0].token_hash).not.toContain(raw);
    });
  });

  it('queue slugs and tenants are separate namespaces (smoke)', async () => {
    const a = await register(t, unique('Smoke'));
    const f = await makeQueue(t, a, { name: 'Walk In' });
    expect(f.queue.slug).toMatch(/^walk-in/);
    expect(f.queue.ticketPrefix).toBe('W');
  });
});
