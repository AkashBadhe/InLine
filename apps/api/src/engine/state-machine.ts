import { EngineAction, EngineEntry, EngineStatus, IllegalTransitionError, TransitionPatch, TransitionResult } from './types';

export interface TransitionOptions {
  graceSeconds?: number;
  placement?: 'end' | 'original';
}

/**
 * Applies a lifecycle action. Returns the new status and the fields to set, or throws
 * IllegalTransitionError. `now` is always injected.
 */
export function applyAction(
  entry: Pick<EngineEntry, 'status' | 'startedAt' | 'callCount' | 'noShowDeadlineAt'>,
  action: EngineAction,
  now: Date,
  opts: TransitionOptions = {},
): TransitionResult {
  const from = entry.status;
  const illegal = () => new IllegalTransitionError(from, action);
  const deadline = () => new Date(now.getTime() + (opts.graceSeconds ?? 300) * 1000);
  const result = (status: EngineStatus, patch: TransitionPatch): TransitionResult => ({ status, patch });

  switch (from) {
    case 'waiting':
      if (action === 'call') {
        return result('called', { calledAt: now, callCount: entry.callCount + 1, noShowDeadlineAt: deadline() });
      }
      if (action === 'cancel') return result('cancelled', { cancelledAt: now });
      throw illegal();

    case 'called':
      switch (action) {
        case 'recall':
          return result('called', { calledAt: now, callCount: entry.callCount + 1, noShowDeadlineAt: deadline() });
        case 'start':
          return result('serving', { startedAt: now, noShowDeadlineAt: null });
        case 'complete':
          return result('served', { startedAt: entry.startedAt ?? now, completedAt: now, noShowDeadlineAt: null });
        case 'skip':
          return result('skipped', { skippedAt: now, noShowDeadlineAt: null });
        case 'noShow':
          if (entry.noShowDeadlineAt && now.getTime() < entry.noShowDeadlineAt.getTime()) throw illegal();
          return result('no_show', { noShowAt: now, noShowDeadlineAt: null });
        case 'cancel':
          return result('cancelled', { cancelledAt: now, noShowDeadlineAt: null });
        default:
          throw illegal();
      }

    case 'serving':
      if (action === 'complete') return result('served', { completedAt: now });
      throw illegal();

    case 'skipped':
    case 'no_show':
      if (action === 'restore') {
        const patch: TransitionPatch = { startedAt: null, resourceId: null, noShowDeadlineAt: null };
        if ((opts.placement ?? 'end') === 'end') patch.queuedAt = now;
        return result('waiting', patch);
      }
      if (action === 'cancel' && from === 'skipped') return result('cancelled', { cancelledAt: now });
      throw illegal();

    default:
      throw illegal();
  }
}
