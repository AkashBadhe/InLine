import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager, In } from '../database/odm';
import { QueueEntry } from './queue-entry.entity';
import { QueueLockRepository } from './queue-lock.repository';
import { QueueReadService, toEngineEntry } from './queue-read.service';
import { Queue } from '../queue/queue.entity';
import { CatalogService } from '../queue/catalog-service.entity';
import { Resource } from '../queue/resource.entity';
import { TenantRepository } from '../tenant/tenant.repository';
import { PushSubscription } from '../notifications/push-subscription.entity';
import { NotificationService } from '../notifications/notification.service';
import { JOB_QUEUE, JOB_TYPES, JobQueue } from '../jobs/job-queue';
import { QueueEventsBus } from '../realtime/queue-events.bus';
import { IllegalTransitionError, StrategyRegistry, applyAction, isApproaching, EngineAction } from '../engine';
import { Clock } from '../common/clock/clock';
import { badRequest, CodedException, conflict, ErrorCodes, notFound } from '../common/error-codes';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';
import { pgConstraint, pgErrorCode, runInTransaction } from '../common/tx/run-in-transaction';
import { businessDate } from '../common/util/business-date';
import { normalizePhone } from '../common/util/phone';
import { generateEntryToken, sha256Hex } from '../common/util/token';

export interface JoinInput {
  name: string;
  phone?: string;
  email?: string;
  serviceId?: string;
  partySize?: number;
  locale?: string;
  clientRequestId?: string;
  priority?: number;
  notes?: string;
}

export interface JoinResult {
  entry: QueueEntry;
  token: string;
  position: number;
  etaMinutes: number | null;
  possibleDuplicate: boolean;
}

export type EntryAction = 'recall' | 'skip' | 'start' | 'serve' | 'cancel' | 'restore';
export type Actor = 'customer' | 'staff';

interface Mutation<T> {
  result: T;
  entryIds: string[];
  deletedEntryIds?: string[];
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const ACTIVE = ['waiting', 'called', 'serving'] as const;

@Injectable()
export class QueueOperationsService {
  private readonly logger = new Logger(QueueOperationsService.name);

  constructor(
    private readonly ds: DataSource,
    private readonly config: ConfigService,
    private readonly clock: Clock,
    private readonly locks: QueueLockRepository,
    private readonly strategies: StrategyRegistry,
    private readonly read: QueueReadService,
    private readonly bus: QueueEventsBus,
    private readonly tenants: TenantRepository,
    private readonly notifications: NotificationService,
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
    @InjectTenantRepo(Queue) private readonly queues: TenantScopedRepository<Queue>,
    @InjectTenantRepo(QueueEntry) private readonly entries: TenantScopedRepository<QueueEntry>,
    @InjectTenantRepo(CatalogService) private readonly services: TenantScopedRepository<CatalogService>,
    @InjectTenantRepo(Resource) private readonly resources: TenantScopedRepository<Resource>,
    @InjectTenantRepo(PushSubscription) private readonly pushSubs: TenantScopedRepository<PushSubscription>,
  ) {}

  // ------------------------------------------------------------------ template

  /** Transaction + queue lock + evaluate job + post-commit event. */
  private async mutate<T>(
    tenantId: string,
    queueId: string,
    fn: (manager: EntityManager, queue: Queue) => Promise<Mutation<T>>,
  ): Promise<T> {
    const out = await runInTransaction(this.ds, async (manager) => {
      await this.locks.lockQueue(manager, tenantId, queueId);
      const queue = await this.queues.withManager(manager).getById(tenantId, queueId);
      const m = await fn(manager, queue);
      await this.jobs.enqueue(
        { tenantId, type: JOB_TYPES.QUEUE_EVALUATE, payload: { queueId }, dedupeKey: `evaluate:${queueId}` },
        manager,
      );
      return m;
    });
    this.bus.publish({ tenantId, queueId, entryIds: out.entryIds, deletedEntryIds: out.deletedEntryIds });
    return out.result;
  }

  /**
   * Entry endpoints know only the entry. Lock order is fixed: unlocked read of queue_id,
   * lock the queue, re-read the entry under the lock.
   */
  private async mutateEntry<T>(
    tenantId: string,
    entryId: string,
    fn: (manager: EntityManager, queue: Queue, entry: QueueEntry) => Promise<Mutation<T>>,
  ): Promise<T> {
    const peek = await this.entries.getById(tenantId, entryId);
    return this.mutate(tenantId, peek.queueId, async (manager, queue) => {
      const entry = await this.entries.withManager(manager).getById(tenantId, entryId);
      return fn(manager, queue, entry);
    });
  }

  // ------------------------------------------------------------------ join

  async join(tenantId: string, queueId: string, input: JoinInput, source: 'self' | 'staff'): Promise<JoinResult> {
    const preQueue = await this.queues.getById(tenantId, queueId);
    const v = await this.validateJoin(tenantId, preQueue, input, source);

    return this.mutate(tenantId, queueId, async (manager, queue) => {
      const entriesRepo = this.entries.withManager(manager);

      // order of checks: clientRequestId first, then state, then capacity
      if (v.clientRequestId) {
        const existing = await entriesRepo.findOne(tenantId, { where: { queueId, clientRequestId: v.clientRequestId } });
        if (existing) throw conflict(ErrorCodes.ALREADY_JOINED, 'You may already be in the queue');
      }
      if (!queue.isActive || !queue.acceptingJoins) throw conflict(ErrorCodes.QUEUE_CLOSED, 'This queue is not accepting people right now');
      if (queue.maxWaiting != null) {
        const waiting = await entriesRepo.count(tenantId, { queueId, status: 'waiting' });
        if (waiting >= queue.maxWaiting) throw conflict(ErrorCodes.QUEUE_FULL, 'This queue is full');
      }

      const tenant = await this.tenants.getById(tenantId);
      const now = this.clock.now();
      const date = businessDate(now, tenant.timezone);
      const counterKey = queue.ticketCounterReset === 'never' ? '1970-01-01' : date;

      let possibleDuplicate = false;
      if (source === 'staff' && v.phone) {
        possibleDuplicate =
          (await entriesRepo.count(tenantId, { queueId, phone: v.phone, status: In([...ACTIVE]) as any })) > 0;
      }

      const est = await this.read.estimateForNewJoiner(tenantId, queue, { priority: v.priority, serviceId: v.serviceId }, manager);
      const withinThreshold = isApproaching(est.position, est.etaMinutes, {
        positions: queue.approachingThresholdPositions,
        minutes: queue.approachingThresholdMinutes,
      });

      // MongoDB has no savepoints: a unique violation aborts the whole transaction, so both unique
      // rules are checked before inserting (client request id above, ticket number below).
      // The queue lock serialises joins, so nothing can slip in between check and insert.
      const token = generateEntryToken();
      let saved: QueueEntry | null = null;
      for (let attempt = 1; attempt <= 3 && !saved; attempt++) {
        const n = await this.locks.nextTicketNumber(manager, tenantId, queueId, counterKey);
        if (await entriesRepo.count(tenantId, { queueId, businessDate: date, displayNumber: n })) continue; // counter was reset
        try {
          saved = await manager.transaction(async (inner) => {
            const repo = this.entries.withManager(inner);
            return repo.save(
              tenantId,
              repo.create(tenantId, {
                queueId,
                branchId: queue.branchId,
                serviceId: v.serviceId,
                tokenHash: sha256Hex(token),
                displayNumber: n,
                displayCode: `${queue.ticketPrefix}-${String(n).padStart(3, '0')}`,
                businessDate: date,
                name: v.name,
                phone: v.phone,
                email: v.email,
                notes: v.notes,
                partySize: v.partySize,
                locale: v.locale,
                source,
                priority: v.priority,
                status: 'waiting',
                queuedAt: now,
                joinedAt: now,
                positionAtJoin: est.position,
                withinThresholdAtJoin: withinThreshold,
                clientRequestId: v.clientRequestId,
              }),
            );
          });
        } catch (err) {
          if (pgErrorCode(err) === '23505') {
            const c = pgConstraint(err);
            if (c === 'UQ_queue_entry_number') continue;
            if (c === 'UQ_queue_entry_client_request') throw conflict(ErrorCodes.ALREADY_JOINED, 'You may already be in the queue');
          }
          throw err;
        }
      }
      if (!saved) throw conflict(ErrorCodes.TICKET_CONFLICT, 'Could not allocate a ticket number, please retry');

      await this.notifications.enqueue(manager, saved, 'joined', 0);
      return {
        result: { entry: saved, token, position: est.position, etaMinutes: est.etaMinutes, possibleDuplicate },
        entryIds: [saved.id],
      };
    });
  }

  private async validateJoin(tenantId: string, queue: Queue, input: JoinInput, source: 'self' | 'staff') {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 80 || CONTROL_CHARS.test(name)) {
      throw badRequest(ErrorCodes.VALIDATION, 'Name is required (1-80 characters)');
    }

    let phone: string | null = null;
    if (queue.phoneMode !== 'hidden' && input.phone !== undefined && input.phone !== null && String(input.phone).trim() !== '') {
      phone = normalizePhone(String(input.phone), this.config.get<string>('i18n.defaultPhoneCountryCode'));
      if (!phone) throw badRequest(ErrorCodes.PHONE_INVALID, 'Phone number is not valid');
    }
    if (queue.phoneMode === 'required' && !phone) throw badRequest(ErrorCodes.PHONE_REQUIRED, 'Phone number is required');

    const email = queue.emailMode === 'hidden' ? null : input.email?.trim() || null;

    let serviceId: string | null = null;
    if (queue.askService) {
      if (!input.serviceId) throw badRequest(ErrorCodes.SERVICE_REQUIRED, 'Please choose a service');
      const svc = await this.services.findOne(tenantId, { where: { id: input.serviceId, queueId: queue.id, isActive: true } }).catch(() => null);
      if (!svc) throw notFound();
      serviceId = svc.id;
    }

    let partySize = 1;
    if (queue.askPartySize && input.partySize !== undefined) {
      partySize = input.partySize;
      if (!Number.isInteger(partySize) || partySize < 1 || partySize > queue.maxPartySize) {
        throw badRequest(ErrorCodes.VALIDATION, `Party size must be between 1 and ${queue.maxPartySize}`);
      }
    }

    let locale = queue.defaultLocale;
    if (input.locale !== undefined && input.locale !== null) {
      if (!this.config.get<string[]>('i18n.supportedLocales').includes(input.locale)) {
        throw badRequest(ErrorCodes.LOCALE_UNSUPPORTED, 'Locale is not supported');
      }
      locale = input.locale;
    }

    let priority = 0;
    if (source === 'staff' && input.priority !== undefined) {
      if (!Number.isInteger(input.priority) || input.priority < 0 || input.priority > 9) {
        throw badRequest(ErrorCodes.VALIDATION, 'Priority must be 0-9');
      }
      priority = queue.priorityEnabled ? input.priority : 0;
    }

    return {
      name,
      phone,
      email,
      serviceId,
      partySize,
      locale,
      priority,
      notes: source === 'staff' ? input.notes?.slice(0, 500) ?? null : null,
      clientRequestId: input.clientRequestId ?? null,
    };
  }

  // ------------------------------------------------------------------ call next

  async callNext(tenantId: string, queueId: string, opts: { resourceId?: string } = {}): Promise<QueueEntry> {
    return this.mutate(tenantId, queueId, async (manager, queue) => {
      const repo = this.entries.withManager(manager);
      const waiting = await repo.find(tenantId, { where: { queueId, status: 'waiting' } });
      if (!waiting.length) throw conflict(ErrorCodes.QUEUE_EMPTY, 'Nobody is waiting');
      const now = this.clock.now();
      const ctx = await this.engineCtx(tenantId, queue, manager, now);
      const picked = this.strategies.get(queue.strategyKey).pickNext(waiting.map(toEngineEntry), ctx);
      const entry = waiting.find((w) => w.id === picked.id);

      if (opts.resourceId) await this.assertResourceUsable(manager, tenantId, queue, opts.resourceId, entry.id);
      const t = applyAction(toEngineEntry(entry), 'call', now, { graceSeconds: queue.noShowGraceSeconds });
      Object.assign(entry, t.patch, { status: t.status, resourceId: opts.resourceId ?? null });
      const saved = await repo.save(tenantId, entry);
      await this.afterCall(manager, saved);
      return { result: saved, entryIds: [saved.id] };
    });
  }

  private async afterCall(manager: EntityManager, entry: QueueEntry): Promise<void> {
    await this.notifications.enqueue(manager, entry, 'ready', entry.callCount);
    await this.jobs.enqueue(
      {
        tenantId: entry.tenantId,
        type: JOB_TYPES.QUEUE_NOSHOW,
        payload: { entryId: entry.id, callCount: entry.callCount, queueId: entry.queueId },
        runAt: entry.noShowDeadlineAt,
        dedupeKey: `noshow:${entry.id}:${entry.callCount}`,
      },
      manager,
    );
  }

  private async engineCtx(tenantId: string, queue: Queue, manager: EntityManager, now: Date) {
    const [services, resources] = await Promise.all([
      this.services.withManager(manager).find(tenantId, { where: { queueId: queue.id } }),
      this.resources.withManager(manager).find(tenantId, { where: { queueId: queue.id } }),
    ]);
    return this.read.engineContext(tenantId, queue, services, resources.filter((r) => !r.archivedAt), now, manager);
  }

  private async assertResourceUsable(manager: EntityManager, tenantId: string, queue: Queue, resourceId: string, exceptEntryId: string) {
    const r = await this.resources.withManager(manager).findById(tenantId, resourceId);
    if (!r || r.queueId !== queue.id || r.archivedAt) throw notFound();
    if (!r.isActive) throw conflict(ErrorCodes.RESOURCE_BUSY, 'This counter is not available');
    const holders = await this.entries
      .withManager(manager)
      .find(tenantId, { where: { queueId: queue.id, resourceId, status: In(['called', 'serving']) as any } });
    if (holders.some((h) => h.id !== exceptEntryId)) throw conflict(ErrorCodes.RESOURCE_BUSY, 'This counter is busy');
  }

  // ------------------------------------------------------------------ other actions

  async act(
    tenantId: string,
    entryId: string,
    action: EntryAction,
    opts: { resourceId?: string; placement?: 'end' | 'original'; actor?: Actor } = {},
  ): Promise<QueueEntry> {
    const engineAction: EngineAction = action === 'serve' ? 'complete' : action;
    return this.mutateEntry(tenantId, entryId, async (manager, queue, entry) => {
      const now = this.clock.now();
      let t;
      try {
        t = applyAction(toEngineEntry(entry), engineAction, now, {
          graceSeconds: queue.noShowGraceSeconds,
          placement: opts.placement ?? 'end',
        });
      } catch (err) {
        if (err instanceof IllegalTransitionError) {
          throw conflict(ErrorCodes.ILLEGAL_TRANSITION, `Cannot ${action} an entry that is ${err.from}`, { from: err.from, action });
        }
        throw err;
      }
      if (action === 'start' && opts.resourceId) {
        await this.assertResourceUsable(manager, tenantId, queue, opts.resourceId, entry.id);
        entry.resourceId = opts.resourceId;
      }
      Object.assign(entry, t.patch, { status: t.status });
      if (action === 'cancel') entry.cancelledBy = opts.actor ?? 'staff';
      const saved = await this.entries.withManager(manager).save(tenantId, entry);
      if (action === 'recall') await this.afterCall(manager, saved);
      return { result: saved, entryIds: [saved.id] };
    });
  }

  /** Staff edits (priority, notes, party size; service only while waiting). */
  async patch(
    tenantId: string,
    entryId: string,
    dto: { priority?: number; notes?: string; partySize?: number; serviceId?: string },
  ): Promise<QueueEntry> {
    return this.mutateEntry(tenantId, entryId, async (manager, queue, entry) => {
      if (entry.status !== 'waiting' && entry.status !== 'called') {
        throw conflict(ErrorCodes.ILLEGAL_TRANSITION, `Cannot edit an entry that is ${entry.status}`, { from: entry.status, action: 'patch' });
      }
      if (dto.serviceId !== undefined) {
        if (entry.status !== 'waiting') {
          throw conflict(ErrorCodes.ILLEGAL_TRANSITION, 'Service can only change while waiting', { from: entry.status, action: 'patch' });
        }
        const svc = await this.services.withManager(manager).findOne(tenantId, { where: { id: dto.serviceId, queueId: queue.id, isActive: true } });
        if (!svc) throw notFound();
        entry.serviceId = svc.id;
      }
      if (dto.priority !== undefined) entry.priority = queue.priorityEnabled ? dto.priority : 0;
      if (dto.notes !== undefined) entry.notes = dto.notes || null;
      if (dto.partySize !== undefined) {
        if (dto.partySize > queue.maxPartySize) throw badRequest(ErrorCodes.VALIDATION, `Party size must be at most ${queue.maxPartySize}`);
        entry.partySize = dto.partySize;
      }
      const saved = await this.entries.withManager(manager).save(tenantId, entry);
      return { result: saved, entryIds: [saved.id] };
    });
  }

  /** Customer locale change (public PATCH). */
  async setLocale(tenantId: string, entryId: string, locale: string): Promise<void> {
    if (!this.config.get<string[]>('i18n.supportedLocales').includes(locale)) {
      throw badRequest(ErrorCodes.LOCALE_UNSUPPORTED, 'Locale is not supported');
    }
    await this.entries.update(tenantId, entryId, { locale });
  }

  // ------------------------------------------------------------------ no-show expiry

  /** Job `queue.noshow`. Returns what happened (used by tests). */
  async expireNoShow(tenantId: string, entryId: string, callCount: number): Promise<'stale' | 'applied' | 'rescheduled' | 'missing'> {
    const peek = await this.entries.findById(tenantId, entryId);
    if (!peek) return 'missing';
    return this.mutate(tenantId, peek.queueId, async (manager, queue) => {
      const repo = this.entries.withManager(manager);
      const entry = await repo.findById(tenantId, entryId);
      if (!entry || entry.status !== 'called' || entry.callCount !== callCount) {
        return { result: 'stale' as const, entryIds: [] };
      }
      const now = this.clock.now();
      if (entry.noShowDeadlineAt && now.getTime() < entry.noShowDeadlineAt.getTime()) {
        // app clock slightly behind the DB clock: never discard a live deadline
        await this.jobs.enqueue(
          {
            tenantId,
            type: JOB_TYPES.QUEUE_NOSHOW,
            payload: { entryId, callCount, queueId: queue.id },
            runAt: new Date(entry.noShowDeadlineAt.getTime() + 1000),
            dedupeKey: `noshow:${entryId}:${callCount}`,
          },
          manager,
        );
        return { result: 'rescheduled' as const, entryIds: [] };
      }
      const t = applyAction(toEngineEntry(entry), 'noShow', now, { graceSeconds: queue.noShowGraceSeconds });
      Object.assign(entry, t.patch, { status: t.status });
      await repo.save(tenantId, entry);
      await this.notifications.skipPendingReady(manager, tenantId, entryId);
      return { result: 'applied' as const, entryIds: [entryId] };
    });
  }

  // ------------------------------------------------------------------ anonymise (design 12)

  async anonymise(tenantId: string, entryId: string, actor: Actor): Promise<{ anonymised: boolean }> {
    const peek = await this.entries.getById(tenantId, entryId);
    if (peek.anonymisedAt) {
      if (actor === 'customer') throw notFound();
      return { anonymised: true };
    }
    return this.mutateEntry(tenantId, entryId, async (manager, queue, entry) => {
      if (entry.anonymisedAt) {
        if (actor === 'customer') throw notFound();
        return { result: { anonymised: true }, entryIds: [] };
      }
      if (entry.status === 'serving') throw conflict(ErrorCodes.ENTRY_IN_SERVICE, 'Finish the service before deleting this entry');
      const now = this.clock.now();
      if (entry.status === 'waiting' || entry.status === 'called') {
        const t = applyAction(toEngineEntry(entry), 'cancel', now, { graceSeconds: queue.noShowGraceSeconds });
        Object.assign(entry, t.patch, { status: t.status, cancelledBy: actor });
      }
      Object.assign(entry, {
        name: null,
        phone: null,
        email: null,
        notes: null,
        tokenHash: null,
        clientRequestId: null,
        anonymisedAt: now,
      });
      await this.entries.withManager(manager).save(tenantId, entry);
      await this.pushSubs.withManager(manager).removeMany(tenantId, { entryId });
      await this.notifications.deleteForEntry(manager, tenantId, entryId);
      await this.jobs.cancelPendingByEntry(tenantId, entryId, manager);
      return { result: { anonymised: true }, entryIds: [entryId], deletedEntryIds: [entryId] };
    });
  }
}
