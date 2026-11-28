import configuration from '../../config/configuration';
import { GoogleAuthGuard } from './google-auth.guard';

function ctx(path: string) {
  const res = { redirect: jest.fn(), cookie: jest.fn(), clearCookie: jest.fn() };
  const req: any = { path, query: {}, cookies: {} };
  return {
    res,
    ctx: { switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }) } as any,
  };
}

const guardWith = (enabled: boolean) => {
  const config = { get: (k: string) => (k === 'google.enabled' ? enabled : k === 'publicWebUrl' ? 'http://web.test' : undefined) };
  return new GoogleAuthGuard(config as any, { create: jest.fn(), verify: jest.fn() } as any);
};

describe('GoogleAuthGuard when Google is not configured', () => {
  it('answers 503 GOOGLE_NOT_CONFIGURED on the start route', async () => {
    const { ctx: c } = ctx('/api/auth/google');
    await expect(guardWith(false).canActivate(c)).rejects.toMatchObject({
      status: 503,
      code: 'GOOGLE_NOT_CONFIGURED',
      message: 'Google sign-in is not configured',
    });
  });

  it('redirects the callback to /login?error=google_not_configured', async () => {
    const { ctx: c, res } = ctx('/api/auth/google/callback');
    await expect(guardWith(false).canActivate(c)).resolves.toBe(false);
    expect(res.redirect).toHaveBeenCalledWith(302, 'http://web.test/login?error=google_not_configured');
  });
});

describe('google config', () => {
  const keys = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_CALLBACK_URL'];
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => keys.forEach((k) => (saved[k] = process.env[k])));
  afterEach(() => keys.forEach((k) => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]))));

  it('is disabled when unset', () => {
    keys.forEach((k) => delete process.env[k]);
    expect(configuration().google.enabled).toBe(false);
  });

  it('is disabled for placeholder values', () => {
    process.env.GOOGLE_CLIENT_ID = 'your-google-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'your-google-client-secret';
    process.env.GOOGLE_CALLBACK_URL = 'http://localhost:3000/api/auth/google/callback';
    expect(configuration().google.enabled).toBe(false);
  });

  it('is enabled with real-looking values', () => {
    process.env.GOOGLE_CLIENT_ID = 'abc.apps.googleusercontent.com';
    process.env.GOOGLE_CLIENT_SECRET = 'GOCSPX-test';
    process.env.GOOGLE_CALLBACK_URL = 'http://localhost:3000/api/auth/google/callback';
    expect(configuration().google.enabled).toBe(true);
  });
});
