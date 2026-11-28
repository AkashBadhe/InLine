import { JwtService } from '@nestjs/jwt';
import { GoogleStateService } from './google-state.service';

const config = { get: (k: string) => (k === 'jwt.secret' ? 'test-secret-test-secret-test-secret' : undefined) };

describe('GoogleStateService', () => {
  const jwt = new JwtService({});
  const svc = new GoogleStateService(jwt, config as any);

  afterEach(() => jest.useRealTimers());

  it('accepts a fresh state with its nonce', () => {
    const { state, nonce } = svc.create();
    expect(svc.verify(state, nonce)).toBe(true);
  });

  it('rejects a wrong nonce or missing values', () => {
    const { state } = svc.create();
    expect(svc.verify(state, 'other')).toBe(false);
    expect(svc.verify(state, undefined)).toBe(false);
    expect(svc.verify(undefined, 'x')).toBe(false);
  });

  it('rejects an expired state', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { state, nonce } = svc.create();
    jest.setSystemTime(new Date('2026-01-01T00:11:00Z'));
    expect(svc.verify(state, nonce)).toBe(false);
  });

  it('rejects a tampered state', () => {
    const { state, nonce } = svc.create();
    expect(svc.verify(state.slice(0, -2) + 'xx', nonce)).toBe(false);
  });

  it('rejects a token signed for another purpose', () => {
    const { nonce } = svc.create();
    const other = jwt.sign({ n: 'x', purpose: 'something-else' }, { secret: 'test-secret-test-secret-test-secret' });
    expect(svc.verify(other, nonce)).toBe(false);
  });
});
