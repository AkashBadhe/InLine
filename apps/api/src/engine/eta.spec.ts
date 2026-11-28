import { estimateWaits, entryDuration } from './eta';
import { isApproaching } from './approaching';
import { FcfsStrategy } from './strategy/fcfs.strategy';
import { EngineContext, EngineEntry } from './types';

const base = new Date('2025-01-01T10:00:00Z').getTime();
const at = (min: number) => new Date(base + min * 60_000);
const s = new FcfsStrategy();

const w = (id: string, min: number, extra: Partial<EngineEntry> = {}): EngineEntry => ({
  id,
  status: 'waiting',
  priority: 0,
  queuedAt: at(min),
  joinedAt: at(min),
  serviceId: null,
  calledAt: null,
  startedAt: null,
  callCount: 0,
  ...extra,
});

const ctx = (over: Partial<EngineContext> = {}): EngineContext => ({
  now: at(0),
  config: { priorityEnabled: false, defaultServiceMinutes: 10, noShowGraceSeconds: 300 },
  services: new Map(),
  servingCapacity: 1,
  observed: new Map(),
  ...over,
});

describe('estimateWaits', () => {
  it('capacity 1: position 1 with a free server is 0, then 10, 20', () => {
    const r = estimateWaits(s, [w('a', 1), w('b', 2), w('c', 3)], ctx());
    expect([r.get('a').etaMinutes, r.get('b').etaMinutes, r.get('c').etaMinutes]).toEqual([0, 10, 20]);
    expect(r.get('b').estimatedStartAt).toEqual(at(10));
  });

  it('capacity 2 and 3 reduce to floor(N/S) * d', () => {
    const list = [w('a', 1), w('b', 2), w('c', 3), w('d', 4), w('e', 5)];
    const r2 = estimateWaits(s, list, ctx({ servingCapacity: 2 }));
    expect(list.map((e) => r2.get(e.id).etaMinutes)).toEqual([0, 0, 10, 10, 20]);
    const r3 = estimateWaits(s, list, ctx({ servingCapacity: 3 }));
    expect(list.map((e) => r3.get(e.id).etaMinutes)).toEqual([0, 0, 0, 10, 10]);
  });

  it('zero active resources gives null ETAs but keeps positions', () => {
    const r = estimateWaits(s, [w('a', 1), w('b', 2)], ctx({ servingCapacity: 0 }));
    expect(r.get('b')).toEqual({ position: 2, etaMinutes: null, estimatedStartAt: null });
  });

  it('mixed service durations', () => {
    const services = new Map([['long', { id: 'long', durationMinutes: 30 }], ['short', { id: 'short', durationMinutes: 5 }]]);
    const r = estimateWaits(s, [w('a', 1, { serviceId: 'long' }), w('b', 2, { serviceId: 'short' }), w('c', 3)], ctx({ services }));
    expect([r.get('a').etaMinutes, r.get('b').etaMinutes, r.get('c').etaMinutes]).toEqual([0, 30, 35]);
  });

  it('busy servers: called contributes full duration, serving contributes the remainder', () => {
    const called = w('x', 0, { status: 'called', calledAt: at(0) });
    const serving = w('y', 0, { status: 'serving', startedAt: at(-4) });
    const r = estimateWaits(s, [called, serving, w('a', 1), w('b', 2)], ctx({ servingCapacity: 2 }));
    // servers free at 6 (serving, 10-4) and 10 (called)
    expect(r.get('a').etaMinutes).toBe(6);
    expect(r.get('b').etaMinutes).toBe(10);
  });

  it('extra occupying entries beyond capacity are ignored', () => {
    const occupied = [w('x', 0, { status: 'called' }), w('y', 0, { status: 'called' })];
    const r = estimateWaits(s, [...occupied, w('a', 1)], ctx({ servingCapacity: 1 }));
    expect(r.get('a').etaMinutes).toBe(10);
  });

  it('observed durations: <5 samples ignored, weight capped at 0.5', () => {
    const e = w('a', 1);
    expect(entryDuration(e, ctx({ observed: new Map([['*', { avgMinutes: 20, sampleCount: 4 }]]) }))).toBe(10);
    expect(entryDuration(e, ctx({ observed: new Map([['*', { avgMinutes: 20, sampleCount: 20 }]]) }))).toBe(15);
    expect(entryDuration(e, ctx({ observed: new Map([['*', { avgMinutes: 20, sampleCount: 500 }]]) }))).toBe(15);
    expect(entryDuration(e, ctx({ observed: new Map([['*', { avgMinutes: 20, sampleCount: 10 }]]) }))).toBe(12.5);
  });

  it('uses the injected now', () => {
    const r = estimateWaits(s, [w('x', 0, { status: 'serving', startedAt: at(0) }), w('a', 1)], ctx({ now: at(3) }));
    expect(r.get('a').etaMinutes).toBe(7);
  });
});

describe('isApproaching', () => {
  it('positions only', () => {
    expect(isApproaching(2, null, { positions: 2, minutes: null })).toBe(true);
    expect(isApproaching(3, null, { positions: 2, minutes: null })).toBe(false);
  });
  it('minutes only (null ETA never matches)', () => {
    expect(isApproaching(9, 15, { positions: null, minutes: 15 })).toBe(true);
    expect(isApproaching(9, 16, { positions: null, minutes: 15 })).toBe(false);
    expect(isApproaching(1, null, { positions: null, minutes: 15 })).toBe(false);
  });
  it('both and neither', () => {
    expect(isApproaching(5, 3, { positions: 2, minutes: 5 })).toBe(true);
    expect(isApproaching(1, 0, { positions: null, minutes: null })).toBe(false);
  });
});
