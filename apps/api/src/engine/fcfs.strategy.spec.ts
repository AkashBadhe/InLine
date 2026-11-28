import { FcfsStrategy } from './strategy/fcfs.strategy';
import { StrategyRegistry } from './strategy/strategy-registry';
import { computePositions } from './positions';
import { applyAction } from './state-machine';
import { EngineContext, EngineEntry, UnknownStrategyError } from './types';

const t0 = new Date('2025-01-01T10:00:00Z').getTime();
const at = (min: number) => new Date(t0 + min * 60_000);

const mk = (id: string, min: number, extra: Partial<EngineEntry> = {}): EngineEntry => ({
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

const ctx = (priorityEnabled = false): EngineContext => ({
  now: at(60),
  config: { priorityEnabled, defaultServiceMinutes: 10, noShowGraceSeconds: 300 },
  services: new Map(),
  servingCapacity: 1,
  observed: new Map(),
});

describe('FcfsStrategy', () => {
  const s = new FcfsStrategy();

  it('orders by queuedAt then id', () => {
    const list = [mk('c', 3), mk('b', 1), mk('a', 1)];
    expect(s.order(list, ctx()).map((e) => e.id)).toEqual(['a', 'b', 'c']);
  });

  it('ignores priority when disabled, even if non-zero', () => {
    const list = [mk('a', 1), mk('b', 2, { priority: 9 })];
    expect(s.order(list, ctx(false)).map((e) => e.id)).toEqual(['a', 'b']);
  });

  it('uses priority first when enabled, then FCFS', () => {
    const list = [mk('a', 1), mk('b', 2, { priority: 5 }), mk('c', 3, { priority: 5 })];
    expect(s.order(list, ctx(true)).map((e) => e.id)).toEqual(['b', 'c', 'a']);
  });

  it('pickNext returns the first or null', () => {
    expect(s.pickNext([mk('a', 1), mk('b', 0)], ctx())?.id).toBe('b');
    expect(s.pickNext([], ctx())).toBeNull();
  });

  it('only waiting entries are ordered', () => {
    expect(s.order([mk('a', 1, { status: 'called' }), mk('b', 2)], ctx()).map((e) => e.id)).toEqual(['b']);
  });
});

describe('positions', () => {
  const s = new FcfsStrategy();
  it('are derived: cancel and skip remove an entry, restore end puts it last, original keeps its place', () => {
    const a = mk('a', 1);
    const b = mk('b', 2);
    const c = mk('c', 3);
    expect([...computePositions(s, [a, b, c], ctx()).entries()]).toEqual([['a', 1], ['b', 2], ['c', 3]]);

    const cancelled = { ...a, status: 'cancelled' as const };
    expect(computePositions(s, [cancelled, b, c], ctx()).get('c')).toBe(2);

    const skipped = { ...b, status: 'skipped' as const };
    expect(computePositions(s, [a, skipped, c], ctx()).get('c')).toBe(2);

    const restoredEnd = { ...b, status: 'waiting' as const, queuedAt: applyAction({ ...b, status: 'skipped', callCount: 1, noShowDeadlineAt: null }, 'restore', at(10), { placement: 'end' }).patch.queuedAt };
    expect(computePositions(s, [a, restoredEnd, c], ctx()).get('b')).toBe(3);
    expect(computePositions(s, [a, { ...b, status: 'waiting' }, c], ctx()).get('b')).toBe(2);
  });
});

describe('StrategyRegistry', () => {
  it('returns fcfs and throws for unknown keys', () => {
    const r = new StrategyRegistry();
    expect(r.get('fcfs').key).toBe('fcfs');
    expect(r.has('nope')).toBe(false);
    expect(() => r.get('nope')).toThrow(UnknownStrategyError);
  });
});
