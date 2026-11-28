import { GoogleAccountService } from './google-account.service';
import { GoogleProfile, GoogleSignInError } from './google.types';
import { FakeClock } from '../../common/clock/clock';

const profile = (over: Partial<GoogleProfile> = {}): GoogleProfile => ({
  sub: 'g-123',
  email: 'ada@example.com',
  emailVerified: true,
  displayName: 'Ada Lovelace',
  givenName: 'Ada',
  ...over,
});

const baseUser = (over: Record<string, unknown> = {}): any => ({
  id: 'u1',
  tenantId: 't1',
  email: 'ada@example.com',
  role: 'owner',
  isActive: true,
  provider: 'local',
  providerId: null,
  emailVerified: false,
  ...over,
});

function setup() {
  const lookup = { userByProvider: jest.fn().mockResolvedValue(null), userByEmail: jest.fn().mockResolvedValue(null) };
  const tokens = { accessToken: 'a', refreshToken: 'r', refreshMaxAgeMs: 1000 };
  const auth = {
    issueTokens: jest.fn().mockResolvedValue(tokens),
    revokeAllForUser: jest.fn().mockResolvedValue(undefined),
    createTenantWithOwner: jest.fn().mockImplementation(async (i: any) =>
      baseUser({ id: 'new', tenantId: 'tnew', email: i.email, provider: i.provider, providerId: i.providerId, emailVerified: true }),
    ),
  };
  const config = { get: jest.fn((k: string) => (k === 'security.bcryptRounds' ? 4 : k === 'i18n.defaultLocale' ? 'en' : undefined)) };
  const users = { update: jest.fn().mockResolvedValue(undefined) };
  const svc = new GoogleAccountService(lookup as any, auth as any, config as any, new FakeClock(new Date('2026-01-01T00:00:00Z')), users as any);
  return { svc, lookup, auth, users, tokens };
}

describe('GoogleAccountService', () => {
  it('links an existing user found by email and issues tokens without creating a tenant', async () => {
    const s = setup();
    s.lookup.userByEmail.mockResolvedValue(baseUser({ emailVerified: true }));
    const res = await s.svc.signIn(profile());
    expect(s.users.update).toHaveBeenCalledWith('t1', 'u1', expect.objectContaining({ provider: 'google', providerId: 'g-123', emailVerified: true }));
    expect(s.auth.createTenantWithOwner).not.toHaveBeenCalled();
    expect(s.auth.issueTokens).toHaveBeenCalledTimes(1);
    expect(res.tokens.accessToken).toBe('a');
    expect(s.auth.revokeAllForUser).not.toHaveBeenCalled();
  });

  it('signs in a user already linked by Google id', async () => {
    const s = setup();
    s.lookup.userByProvider.mockResolvedValue(baseUser({ provider: 'google', providerId: 'g-123', emailVerified: true }));
    await s.svc.signIn(profile());
    expect(s.lookup.userByEmail).not.toHaveBeenCalled();
    expect(s.auth.issueTokens).toHaveBeenCalledTimes(1);
  });

  it('rejects a user linked to a different Google account', async () => {
    const s = setup();
    s.lookup.userByEmail.mockResolvedValue(baseUser({ providerId: 'other', provider: 'google' }));
    await expect(s.svc.signIn(profile())).rejects.toMatchObject({ code: 'account_conflict' });
    expect(s.auth.issueTokens).not.toHaveBeenCalled();
  });

  it('revokes refresh tokens when linking a locally-unverified account', async () => {
    const s = setup();
    s.lookup.userByEmail.mockResolvedValue(baseUser({ emailVerified: false }));
    await s.svc.signIn(profile());
    expect(s.auth.revokeAllForUser).toHaveBeenCalledWith('t1', 'u1');
  });

  it('replaces the password hash only when linking an unverified account', async () => {
    const unverified = setup();
    unverified.lookup.userByEmail.mockResolvedValue(baseUser({ emailVerified: false, passwordHash: 'old-hash' }));
    await unverified.svc.signIn(profile());
    const patch = unverified.users.update.mock.calls[0][2];
    expect(patch.passwordHash).toEqual(expect.any(String));
    expect(patch.passwordHash).not.toBe('old-hash');
    expect(patch.emailVerified).toBe(true);

    const verified = setup();
    verified.lookup.userByEmail.mockResolvedValue(baseUser({ emailVerified: true, passwordHash: 'old-hash' }));
    await verified.svc.signIn(profile());
    expect(verified.users.update.mock.calls[0][2]).not.toHaveProperty('passwordHash');
  });

  it('creates a new tenant with the user as owner through the shared path', async () => {
    const s = setup();
    await s.svc.signIn(profile());
    expect(s.auth.createTenantWithOwner).toHaveBeenCalledTimes(1);
    const arg = s.auth.createTenantWithOwner.mock.calls[0][0];
    expect(arg).toMatchObject({
      businessName: "Ada's Business",
      ownerName: 'Ada Lovelace',
      email: 'ada@example.com',
      provider: 'google',
      providerId: 'g-123',
      emailVerified: true,
    });
    expect(typeof arg.passwordHash).toBe('string');
    expect(s.auth.issueTokens).toHaveBeenCalledTimes(1);
  });

  it('rejects an unverified Google email without any writes', async () => {
    const s = setup();
    await expect(s.svc.signIn(profile({ emailVerified: false }))).rejects.toBeInstanceOf(GoogleSignInError);
    await expect(s.svc.signIn(profile({ emailVerified: false }))).rejects.toMatchObject({ code: 'email_not_verified' });
    expect(s.lookup.userByEmail).not.toHaveBeenCalled();
    expect(s.auth.createTenantWithOwner).not.toHaveBeenCalled();
    expect(s.users.update).not.toHaveBeenCalled();
    expect(s.auth.issueTokens).not.toHaveBeenCalled();
  });

  it('rejects a disabled user and issues no tokens', async () => {
    const s = setup();
    s.lookup.userByEmail.mockResolvedValue(baseUser({ isActive: false }));
    await expect(s.svc.signIn(profile())).rejects.toMatchObject({ code: 'account_disabled' });
    expect(s.auth.issueTokens).not.toHaveBeenCalled();
    expect(s.users.update).not.toHaveBeenCalled();
  });
});
