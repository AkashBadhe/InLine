import { normalizePhone } from './phone';
import { defaultTicketPrefix, isReservedSlug, isValidSlug, slugCandidate, slugify } from './slug';
import { businessDate } from './business-date';
import { generateEntryToken, isValidEntryToken, sha256Hex } from './token';
import { scrubUrl } from './scrub-url';
import { isStrongPassword, isValidTimezone } from './validators';

describe('phone', () => {
  it('normalises national, trunk-prefix, 00 and + numbers', () => {
    expect(normalizePhone('98765 43210')).toBe('+919876543210');
    expect(normalizePhone('09876543210')).toBe('+919876543210');
    expect(normalizePhone('00 44 7911 123456')).toBe('+447911123456');
    expect(normalizePhone('+1 (415) 555-0132')).toBe('+14155550132');
    expect(normalizePhone('9876543210', '+44')).toBe('+449876543210');
  });
  it('rejects invalid numbers', () => {
    expect(normalizePhone('abc')).toBeNull();
    expect(normalizePhone('123')).toBeNull();
    expect(normalizePhone('+0123456789')).toBeNull();
    expect(normalizePhone('')).toBeNull();
  });
});

describe('slug', () => {
  it('slugifies, pads short results and handles non-Latin names', () => {
    expect(slugify('Spice Garden!')).toBe('spice-garden');
    expect(slugify('Café Zoë')).toBe('cafe-zoe');
    expect(slugify('ab')).toBe('ab-biz');
    expect(slugify('मेरी दुकान')).toBe('biz');
    expect(slugify('x'.repeat(200)).length).toBeLessThanOrEqual(80);
  });
  it('validates and flags reserved words', () => {
    expect(isValidSlug('spice-garden')).toBe(true);
    expect(isValidSlug('Spice')).toBe(false);
    expect(isValidSlug('ab')).toBe(false);
    expect(isValidSlug('a--b')).toBe(false);
    expect(isReservedSlug('api')).toBe(true);
    expect(isReservedSlug('my-shop')).toBe(false);
  });
  it('suffixes candidates and keeps the 80 char limit', () => {
    expect(slugCandidate('shop', 1)).toBe('shop');
    expect(slugCandidate('shop', 3)).toBe('shop-3');
    expect(slugCandidate('a'.repeat(80), 20).length).toBeLessThanOrEqual(80);
  });
  it('default ticket prefix is ASCII only', () => {
    expect(defaultTicketPrefix('dine-in')).toBe('D');
    expect(defaultTicketPrefix('Éclair')).toBe('E');
    expect(defaultTicketPrefix('दुकान')).toBe('Q');
    expect(defaultTicketPrefix('123')).toBe('Q');
  });
});

describe('business date', () => {
  it('uses the tenant timezone around midnight', () => {
    const t = new Date('2025-03-01T20:00:00Z'); // 01:30 next day in Kolkata
    expect(businessDate(t, 'Asia/Kolkata')).toBe('2025-03-02');
    expect(businessDate(t, 'UTC')).toBe('2025-03-01');
  });
  it('handles a DST zone', () => {
    expect(businessDate(new Date('2025-03-09T06:30:00Z'), 'America/New_York')).toBe('2025-03-09');
    expect(businessDate(new Date('2025-03-09T04:30:00Z'), 'America/New_York')).toBe('2025-03-08');
  });
});

describe('token', () => {
  it('is 43 chars base64url, unique, and hashed with sha256', () => {
    const a = generateEntryToken();
    const b = generateEntryToken();
    expect(a).toHaveLength(43);
    expect(isValidEntryToken(a)).toBe(true);
    expect(a).not.toBe(b);
    expect(sha256Hex(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(isValidEntryToken('short')).toBe(false);
  });
});

describe('scrubUrl', () => {
  const token = 'A'.repeat(43);
  it('masks entry tokens and drops the query string', () => {
    expect(scrubUrl(`/api/public/entries/${token}/status?x=1`)).toBe('/api/public/entries/:token/status');
    expect(scrubUrl(`/t/${token}`)).toBe('/t/:token');
    expect(scrubUrl('/api/queues/1')).toBe('/api/queues/1');
    expect(scrubUrl(undefined)).toBe('');
  });
});

describe('validators', () => {
  it('password policy: length, bytes, letter and digit', () => {
    expect(isStrongPassword('abcdefghi1')).toBe(true);
    expect(isStrongPassword('short1a')).toBe(false);
    expect(isStrongPassword('abcdefghijk')).toBe(false);
    expect(isStrongPassword('1234567890')).toBe(false);
    expect(isStrongPassword('é'.repeat(37) + '1')).toBe(false); // > 72 bytes
  });
  it('timezone validator', () => {
    expect(isValidTimezone('Asia/Kolkata')).toBe(true);
    expect(isValidTimezone('UTC')).toBe(true);
    expect(isValidTimezone('Mars/Base')).toBe(false);
  });
});
