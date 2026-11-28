import { EntryTokenCrypto } from './entry-token-crypto';
import { isAllowedPushEndpoint } from './push-endpoint';
import { NotificationService } from './notification.service';
import { ChannelResult, NotificationChannel } from './notification-channel';
import { retryDelayMs } from '../jobs/job-queue';
import { decideRefresh, REFRESH_RETRY_DELAYS_MS } from '../auth/refresh-decision';

describe('EntryTokenCrypto', () => {
  const crypto = new EntryTokenCrypto(Buffer.alloc(32, 9).toString('base64'));
  it('round-trips and uses a fresh IV per call', () => {
    const token = 'T'.repeat(43);
    const a = crypto.encrypt(token);
    const b = crypto.encrypt(token);
    expect(a).not.toBe(b);
    expect(a).not.toContain(token);
    expect(crypto.decrypt(a)).toBe(token);
  });
  it('detects tampering and key rotation', () => {
    const enc = crypto.encrypt('secret-token');
    const buf = Buffer.from(enc, 'base64url');
    buf[buf.length - 1] ^= 1;
    expect(crypto.decrypt(buf.toString('base64url'))).toBeNull();
    expect(new EntryTokenCrypto(Buffer.alloc(32, 1).toString('base64')).decrypt(enc)).toBeNull();
    expect(crypto.decrypt('garbage')).toBeNull();
  });
  it('rejects a wrong key length', () => {
    expect(() => new EntryTokenCrypto(Buffer.alloc(8).toString('base64'))).toThrow();
  });
});

describe('isAllowedPushEndpoint', () => {
  const allow = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', '*.notify.windows.com'];
  it.each([
    ['https://fcm.googleapis.com/fcm/send/abc', true],
    ['https://updates.push.services.mozilla.com/wpush/v2/x', true],
    ['https://wns2-par02p.notify.windows.com/w/?token=x', true],
    ['https://a.b.notify.windows.com/x', true],
    ['https://notify.windows.com/x', false],
    ['https://evilnotify.windows.com/x', false],
    ['http://fcm.googleapis.com/x', false],
    ['https://user:pw@fcm.googleapis.com/x', false],
    ['https://fcm.googleapis.com:8443/x', false],
    ['https://127.0.0.1/x', false],
    ['https://[::1]/x', false],
    ['https://example.com/x', false],
    ['not a url', false],
  ])('%s -> %s', (url, expected) => {
    expect(isAllowedPushEndpoint(url, allow)).toBe(expected);
  });
});

describe('NotificationService with a fake third channel (no engine changes)', () => {
  const entry: any = { id: 'e1', tenantId: 't1', status: 'waiting', locale: 'en', displayCode: 'A-001', name: 'N', phone: null, email: null };
  const fake = (key: string, ready = true): NotificationChannel => ({
    key,
    isEnabled: () => true,
    isReady: async () => ready,
    send: async (): Promise<ChannelResult> => ({ ok: true }),
  });

  const build = (channels: NotificationChannel[], enabledChannels: string[], enabledTypes = ['joined', 'approaching', 'ready']) => {
    const inserted: string[] = [];
    const jobs = { enqueue: jest.fn(async () => undefined) };
    const repo = {
      insertIfAbsent: jest.fn(async (_t: string, _e: string, _type: string, channel: string, _s: number) => {
        const key = `${channel}`;
        if (inserted.includes(key)) return null; // conflict: already handled
        inserted.push(key);
        return `n-${channel}`;
      }),
    };
    const settings: any = { findOne: async () => ({ enabledTypes, enabledChannels }), withManager: () => settings };
    const svc = new NotificationService(channels, jobs as any, repo as any, settings, {} as any, {} as any, {} as any);
    return { svc, jobs, repo };
  };

  it('registers a new channel by configuration only', async () => {
    const { svc, jobs } = build([fake('console'), fake('whatsapp')], ['console', 'whatsapp']);
    expect(svc.channelKeys()).toEqual(['console', 'whatsapp']);
    expect(await svc.enqueue(undefined, entry, 'ready', 1)).toBe(2);
    expect(jobs.enqueue).toHaveBeenCalledTimes(2);
  });

  it('filters by tenant channels, enabled types and readiness', async () => {
    expect(await build([fake('console'), fake('sms')], ['console']).svc.enqueue(undefined, entry, 'joined', 0)).toBe(1);
    expect(await build([fake('console')], ['console'], ['ready']).svc.enqueue(undefined, entry, 'joined', 0)).toBe(0);
    expect(await build([fake('web-push', false)], ['web-push']).svc.enqueue(undefined, entry, 'joined', 0)).toBe(0);
  });

  it('a repeated enqueue of the same (entry, type, channel, sequence) creates one job', async () => {
    const { svc, jobs } = build([fake('console')], ['console']);
    expect(await svc.enqueue(undefined, entry, 'ready', 1)).toBe(1);
    expect(await svc.enqueue(undefined, entry, 'ready', 1)).toBe(0);
    expect(jobs.enqueue).toHaveBeenCalledTimes(1);
  });
});

describe('retry and refresh helpers', () => {
  it('backoff is 5s * 2^(n-1) capped at 5 minutes', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(retryDelayMs)).toEqual([5000, 10000, 20000, 40000, 80000, 160000, 300000, 300000]);
  });
  it('refresh reuse-grace decision', () => {
    const now = new Date('2025-01-01T00:00:30Z');
    const future = new Date('2025-01-08T00:00:00Z');
    expect(decideRefresh({ revokedAt: null, expiresAt: future }, now, 10)).toBe('ok');
    expect(decideRefresh({ revokedAt: null, expiresAt: new Date('2025-01-01T00:00:00Z') }, now, 10)).toBe('expired');
    expect(decideRefresh({ revokedAt: new Date('2025-01-01T00:00:25Z'), expiresAt: future }, now, 10)).toBe('grace');
    expect(decideRefresh({ revokedAt: new Date('2025-01-01T00:00:10Z'), expiresAt: future }, now, 10)).toBe('reuse');
    expect(REFRESH_RETRY_DELAYS_MS).toEqual([300, 1000]);
  });
});
