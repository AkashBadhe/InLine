import { businessDate, zonedDayEnd, zonedDayStart } from './business-date';

describe('zonedDayStart / zonedDayEnd', () => {
  it('Asia/Kolkata (UTC+5:30, no DST)', () => {
    expect(zonedDayStart('2026-11-28', 'Asia/Kolkata').toISOString()).toBe('2026-11-27T18:30:00.000Z');
    expect(zonedDayEnd('2026-11-28', 'Asia/Kolkata').toISOString()).toBe('2026-11-28T18:30:00.000Z');
  });

  it('UTC', () => {
    expect(zonedDayStart('2026-01-31', 'UTC').toISOString()).toBe('2026-01-31T00:00:00.000Z');
    expect(zonedDayEnd('2026-01-31', 'UTC').toISOString()).toBe('2026-02-01T00:00:00.000Z');
  });

  it('handles DST days (Europe/London spring forward and fall back)', () => {
    expect(zonedDayStart('2026-03-29', 'Europe/London').toISOString()).toBe('2026-03-29T00:00:00.000Z'); // GMT midnight
    expect(zonedDayEnd('2026-03-29', 'Europe/London').toISOString()).toBe('2026-03-29T23:00:00.000Z'); // 23 h day
    expect(zonedDayStart('2026-10-25', 'Europe/London').toISOString()).toBe('2026-10-24T23:00:00.000Z'); // BST midnight
    expect(zonedDayEnd('2026-10-25', 'Europe/London').toISOString()).toBe('2026-10-26T00:00:00.000Z'); // 25 h day
  });

  it('round-trips with businessDate', () => {
    const start = zonedDayStart('2026-07-04', 'America/New_York');
    expect(businessDate(start, 'America/New_York')).toBe('2026-07-04');
    expect(businessDate(new Date(start.getTime() - 1), 'America/New_York')).toBe('2026-07-03');
  });
});
