import { QueueEntry } from './queue-entry.entity';

/** Dashboard representation of an entry. Never exposes the token hash. */
export const entryDto = (e: QueueEntry) => ({
  id: e.id,
  queueId: e.queueId,
  displayCode: e.displayCode,
  status: e.status,
  name: e.name,
  phone: e.phone,
  email: e.email,
  notes: e.notes,
  partySize: e.partySize,
  serviceId: e.serviceId,
  resourceId: e.resourceId,
  priority: e.priority,
  source: e.source,
  locale: e.locale,
  joinedAt: e.joinedAt,
  calledAt: e.calledAt,
  startedAt: e.startedAt,
  completedAt: e.completedAt,
  cancelledAt: e.cancelledAt,
  skippedAt: e.skippedAt,
  noShowAt: e.noShowAt,
  callCount: e.callCount,
  noShowDeadlineAt: e.noShowDeadlineAt,
  anonymisedAt: e.anonymisedAt,
});
