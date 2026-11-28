import { applyAction } from './state-machine';
import { EngineAction, EngineStatus, IllegalTransitionError } from './types';

const now = new Date('2025-01-01T10:00:00Z');
const entry = (status: EngineStatus, extra: any = {}) => ({
  status,
  startedAt: null as Date | null,
  callCount: 0,
  noShowDeadlineAt: null as Date | null,
  ...extra,
});

const ALL_STATUSES: EngineStatus[] = ['waiting', 'called', 'serving', 'served', 'cancelled', 'skipped', 'no_show'];
const ALL_ACTIONS: EngineAction[] = ['call', 'cancel', 'recall', 'start', 'complete', 'skip', 'noShow', 'restore'];

const LEGAL: Record<string, EngineStatus> = {
  'waiting:call': 'called',
  'waiting:cancel': 'cancelled',
  'called:recall': 'called',
  'called:start': 'serving',
  'called:complete': 'served',
  'called:skip': 'skipped',
  'called:noShow': 'no_show',
  'called:cancel': 'cancelled',
  'serving:complete': 'served',
  'skipped:restore': 'waiting',
  'no_show:restore': 'waiting',
  'skipped:cancel': 'cancelled',
};

describe('state machine', () => {
  it.each(
    ALL_STATUSES.flatMap((s) => ALL_ACTIONS.map((a) => [s, a] as const)),
  )('%s + %s', (status, action) => {
    const expected = LEGAL[`${status}:${action}`];
    const e = entry(status, status === 'called' ? { noShowDeadlineAt: new Date(now.getTime() - 1000) } : {});
    if (!expected) {
      expect(() => applyAction(e, action, now)).toThrow(IllegalTransitionError);
    } else {
      expect(applyAction(e, action, now).status).toBe(expected);
    }
  });

  it('call sets calledAt, callCount and the no-show deadline', () => {
    const r = applyAction(entry('waiting'), 'call', now, { graceSeconds: 120 });
    expect(r.patch.calledAt).toEqual(now);
    expect(r.patch.callCount).toBe(1);
    expect(r.patch.noShowDeadlineAt).toEqual(new Date(now.getTime() + 120_000));
  });

  it('recall increments callCount and moves the deadline', () => {
    const r = applyAction(entry('called', { callCount: 1 }), 'recall', now, { graceSeconds: 60 });
    expect(r.patch.callCount).toBe(2);
    expect(r.patch.noShowDeadlineAt).toEqual(new Date(now.getTime() + 60_000));
  });

  it('start clears the deadline and complete from called sets startedAt', () => {
    expect(applyAction(entry('called'), 'start', now).patch).toEqual({ startedAt: now, noShowDeadlineAt: null });
    expect(applyAction(entry('called'), 'complete', now).patch.startedAt).toEqual(now);
  });

  it('noShow before the deadline is illegal', () => {
    const e = entry('called', { noShowDeadlineAt: new Date(now.getTime() + 5000) });
    expect(() => applyAction(e, 'noShow', now)).toThrow(IllegalTransitionError);
  });

  it('restore with placement end moves queuedAt to now; original keeps it and calledAt/callCount are untouched', () => {
    const end = applyAction(entry('skipped', { callCount: 2 }), 'restore', now, { placement: 'end' });
    expect(end.patch.queuedAt).toEqual(now);
    expect(end.patch).not.toHaveProperty('calledAt');
    expect(end.patch).not.toHaveProperty('callCount');
    const orig = applyAction(entry('no_show'), 'restore', now, { placement: 'original' });
    expect(orig.patch).not.toHaveProperty('queuedAt');
    expect(orig.patch.resourceId).toBeNull();
  });

  it('IllegalTransitionError carries from and action', () => {
    try {
      applyAction(entry('served'), 'cancel', now);
      fail('should throw');
    } catch (e: any) {
      expect(e.from).toBe('served');
      expect(e.action).toBe('cancel');
    }
  });
});
