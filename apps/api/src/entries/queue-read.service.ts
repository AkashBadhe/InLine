import { Injectable } from '@nestjs/common';
import { EntityManager, In, IsNull } from '../database/odm';
import { Queue } from '../queue/queue.entity';
import { CatalogService } from '../queue/catalog-service.entity';
import { Resource } from '../queue/resource.entity';
import { QueueEntry } from './queue-entry.entity';
import { Branch } from '../branch/branch.entity';
import { PushSubscription } from '../notifications/push-subscription.entity';
import { QueueReadRepository } from './queue-read.repository';
import { TenantRepository } from '../tenant/tenant.repository';
import {
  EngineContext,
  EngineEntry,
  ObservedStat,
  StrategyRegistry,
  WaitEstimate,
  estimateWaits,
} from '../engine';
import { Clock } from '../common/clock/clock';
import { notFound } from '../common/error-codes';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';
import { businessDate } from '../common/util/business-date';

export type QueueState = 'open' | 'paused' | 'closed';

export interface EntryView {
  status: string;
  position: number | null;
  waitingAhead: number | null;
  etaMinutes: number | null;
  estimatedStartAt: Date | null;
  nowServing: string | null;
  resourceName: string | null;
  calledAt: Date | null;
  graceDeadlineAt: Date | null;
  queueState: QueueState;
}

export interface QueueSnapshot {
  queue: { id: string; name: string; acceptingJoins: boolean; isActive: boolean; displayPrefix: string };
  waiting: Array<{
    id: string;
    displayCode: string;
    name: string | null;
    phone: string | null;
    partySize: number;
    serviceName: string | null;
    priority: number;
    position: number;
    etaMinutes: number | null;
    joinedAt: Date;
    hasPush: boolean;
  }>;
  called: Array<{
    id: string;
    displayCode: string;
    name: string | null;
    resourceName: string | null;
    calledAt: Date;
    noShowDeadlineAt: Date | null;
    callCount: number;
  }>;
  serving: Array<{ id: string; displayCode: string; name: string | null; resourceName: string | null; startedAt: Date | null }>;
  resources: Array<{ id: string; name: string; type: string; isActive: boolean; busyWith: string | null }>;
  stats: {
    waitingCount: number;
    servedToday: number;
    avgWaitTodayMin: number | null;
    avgServiceTodayMin: number | null;
    activeResources: number;
  };
}

export interface QueueView {
  queue: Queue;
  snapshot: QueueSnapshot;
  entries: Map<string, EntryView>;
  nowServing: string | null;
  estimates: Map<string, WaitEstimate>;
  resources: Resource[];
  services: CatalogService[];
}

export const queueState = (q: Pick<Queue, 'isActive' | 'acceptingJoins'>): QueueState =>
  !q.isActive ? 'closed' : !q.acceptingJoins ? 'paused' : 'open';

export const toEngineEntry = (e: QueueEntry): EngineEntry => ({
  id: e.id,
  status: e.status,
  priority: e.priority,
  queuedAt: e.queuedAt,
  joinedAt: e.joinedAt,
  serviceId: e.serviceId,
  calledAt: e.calledAt,
  startedAt: e.startedAt,
  callCount: e.callCount,
  noShowDeadlineAt: e.noShowDeadlineAt,
});

const ACTIVE = ['waiting', 'called', 'serving'] as const;
const FOURTEEN_DAYS_MS = 14 * 24 * 3600 * 1000;

@Injectable()
export class QueueReadService {
  constructor(
    private readonly clock: Clock,
    private readonly strategies: StrategyRegistry,
    private readonly readRepo: QueueReadRepository,
    private readonly tenants: TenantRepository,
    @InjectTenantRepo(Queue) private readonly queues: TenantScopedRepository<Queue>,
    @InjectTenantRepo(QueueEntry) private readonly entries: TenantScopedRepository<QueueEntry>,
    @InjectTenantRepo(CatalogService) private readonly services: TenantScopedRepository<CatalogService>,
    @InjectTenantRepo(Resource) private readonly resources: TenantScopedRepository<Resource>,
    @InjectTenantRepo(PushSubscription) private readonly pushSubs: TenantScopedRepository<PushSubscription>,
    @InjectTenantRepo(Branch) private readonly branches: TenantScopedRepository<Branch>,
  ) {}

  /** Non-archived active resources; 1 when there are no (non-archived) rows; 0 when all are on break. */
  static capacity(resources: Resource[]): number {
    const live = resources.filter((r) => !r.archivedAt);
    if (live.length === 0) return 1;
    return live.filter((r) => r.isActive).length;
  }

  async engineContext(
    tenantId: string,
    queue: Queue,
    services: CatalogService[],
    resources: Resource[],
    now: Date,
    manager?: EntityManager,
  ): Promise<EngineContext> {
    const since = new Date(now.getTime() - FOURTEEN_DAYS_MS);
    const observed = new Map<string, ObservedStat>();
    const [perService, overall] = await Promise.all([
      this.readRepo.observedByService(tenantId, queue.id, since, manager),
      this.readRepo.observedOverall(tenantId, queue.id, since, manager),
    ]);
    for (const r of perService) if (r.serviceId) observed.set(r.serviceId, { avgMinutes: r.avgMinutes, sampleCount: r.sampleCount });
    if (overall) observed.set('*', { avgMinutes: overall.avgMinutes, sampleCount: overall.sampleCount });
    return {
      now,
      config: {
        priorityEnabled: queue.priorityEnabled,
        defaultServiceMinutes: queue.defaultServiceMinutes,
        noShowGraceSeconds: queue.noShowGraceSeconds,
      },
      services: new Map(services.map((s) => [s.id, { id: s.id, durationMinutes: s.durationMinutes }])),
      servingCapacity: QueueReadService.capacity(resources),
      observed,
    };
  }

  /** Active entries + ETA of one synthetic waiting entry appended to the real list. */
  async estimateForNewJoiner(
    tenantId: string,
    queue: Queue,
    opts: { priority?: number; serviceId?: string | null } = {},
    manager?: EntityManager,
  ): Promise<{ position: number; etaMinutes: number | null }> {
    const entriesRepo = manager ? this.entries.withManager(manager) : this.entries;
    const servicesRepo = manager ? this.services.withManager(manager) : this.services;
    const resourcesRepo = manager ? this.resources.withManager(manager) : this.resources;
    const now = this.clock.now();
    const [active, services, resources] = await Promise.all([
      entriesRepo.find(tenantId, { where: { queueId: queue.id, status: In([...ACTIVE]) } }),
      servicesRepo.find(tenantId, { where: { queueId: queue.id } }),
      resourcesRepo.find(tenantId, { where: { queueId: queue.id, archivedAt: IsNull() } }),
    ]);
    const ctx = await this.engineContext(tenantId, queue, services, resources, now, manager);
    const engine = active.map(toEngineEntry);
    engine.push({
      id: '~new',
      status: 'waiting',
      priority: opts.priority ?? 0,
      queuedAt: now,
      joinedAt: now,
      serviceId: opts.serviceId ?? null,
      calledAt: null,
      startedAt: null,
      callCount: 0,
    });
    const est = estimateWaits(this.strategies.get(queue.strategyKey), engine, ctx).get('~new');
    return { position: est.position, etaMinutes: est.etaMinutes };
  }

  /** Loads the active entries once, runs the engine once, returns dashboard snapshot and per-entry views. */
  async buildQueueView(tenantId: string, queueId: string): Promise<QueueView> {
    const queue = await this.queues.getById(tenantId, queueId);
    const tenant = await this.tenants.getById(tenantId);
    if (!tenant) throw notFound();
    const now = this.clock.now();
    const [active, services, resources] = await Promise.all([
      this.entries.find(tenantId, { where: { queueId, status: In([...ACTIVE]) } }),
      this.services.find(tenantId, { where: { queueId } }),
      this.resources.find(tenantId, { where: { queueId, archivedAt: IsNull() }, order: { name: 'ASC' } }),
    ]);
    const ctx = await this.engineContext(tenantId, queue, services, resources, now);
    const strategy = this.strategies.get(queue.strategyKey);
    const estimates = estimateWaits(strategy, active.map(toEngineEntry), ctx);
    const state = queueState(queue);

    const serviceName = new Map(services.map((s) => [s.id, s.name]));
    const resourceName = new Map(resources.map((r) => [r.id, r.name]));
    const waiting = active.filter((e) => e.status === 'waiting');
    const called = active.filter((e) => e.status === 'called');
    const serving = active.filter((e) => e.status === 'serving');

    const pushRows = waiting.length
      ? await this.pushSubs.find(tenantId, { where: { entryId: In(waiting.map((w) => w.id)) }, select: ['id', 'entryId'] as any })
      : [];
    const hasPush = new Set(pushRows.map((p) => p.entryId));

    const serveOrder = [...called, ...serving].sort((a, b) => (b.calledAt?.getTime() ?? 0) - (a.calledAt?.getTime() ?? 0));
    const nowServing = serveOrder[0]?.displayCode ?? null;

    const today = await this.readRepo.todayStats(tenantId, queueId, businessDate(now, tenant.timezone), tenant.timezone);

    const busy = new Map<string, string>();
    for (const e of [...called, ...serving]) if (e.resourceId) busy.set(e.resourceId, e.displayCode);

    const waitingSorted = waiting
      .map((e) => ({ e, est: estimates.get(e.id) }))
      .sort((a, b) => a.est.position - b.est.position);

    const snapshot: QueueSnapshot = {
      queue: {
        id: queue.id,
        name: queue.name,
        acceptingJoins: queue.acceptingJoins,
        isActive: queue.isActive,
        displayPrefix: queue.ticketPrefix,
      },
      waiting: waitingSorted.map(({ e, est }) => ({
        id: e.id,
        displayCode: e.displayCode,
        name: e.name,
        phone: e.phone,
        partySize: e.partySize,
        serviceName: e.serviceId ? serviceName.get(e.serviceId) ?? null : null,
        priority: e.priority,
        position: est.position,
        etaMinutes: est.etaMinutes,
        joinedAt: e.joinedAt,
        hasPush: hasPush.has(e.id),
      })),
      called: called
        .sort((a, b) => (a.calledAt?.getTime() ?? 0) - (b.calledAt?.getTime() ?? 0))
        .map((e) => ({
          id: e.id,
          displayCode: e.displayCode,
          name: e.name,
          resourceName: e.resourceId ? resourceName.get(e.resourceId) ?? null : null,
          calledAt: e.calledAt,
          noShowDeadlineAt: e.noShowDeadlineAt,
          callCount: e.callCount,
        })),
      serving: serving.map((e) => ({
        id: e.id,
        displayCode: e.displayCode,
        name: e.name,
        resourceName: e.resourceId ? resourceName.get(e.resourceId) ?? null : null,
        startedAt: e.startedAt,
      })),
      resources: resources.map((r) => ({
        id: r.id,
        name: r.name,
        type: r.type,
        isActive: r.isActive,
        busyWith: busy.get(r.id) ?? null,
      })),
      stats: {
        waitingCount: waiting.length,
        servedToday: today.servedToday,
        avgWaitTodayMin: today.avgWaitTodayMin,
        avgServiceTodayMin: today.avgServiceTodayMin,
        activeResources: resources.filter((r) => r.isActive).length,
      },
    };

    const views = new Map<string, EntryView>();
    for (const e of active) {
      const est = estimates.get(e.id);
      views.set(e.id, {
        status: e.status,
        position: est ? est.position : null,
        waitingAhead: est ? est.position - 1 : null,
        etaMinutes: est ? est.etaMinutes : null,
        estimatedStartAt: est ? est.estimatedStartAt : null,
        nowServing,
        resourceName: e.resourceId ? resourceName.get(e.resourceId) ?? null : null,
        calledAt: e.calledAt,
        graceDeadlineAt: e.status === 'called' ? e.noShowDeadlineAt : null,
        queueState: state,
      });
    }
    return { queue, snapshot, entries: views, nowServing, estimates, resources, services };
  }

  /** View for an entry that is no longer active (served, cancelled, no_show, skipped...). */
  terminalView(e: QueueEntry, view: QueueView): EntryView {
    const res = view.resources.find((r) => r.id === e.resourceId);
    return {
      status: e.status,
      position: null,
      waitingAhead: null,
      etaMinutes: null,
      estimatedStartAt: null,
      nowServing: view.nowServing,
      resourceName: res?.name ?? null,
      calledAt: e.calledAt,
      graceDeadlineAt: null,
      queueState: queueState(view.queue),
    };
  }

  async entryView(tenantId: string, entry: QueueEntry): Promise<{ view: EntryView; queueView: QueueView }> {
    const queueView = await this.buildQueueView(tenantId, entry.queueId);
    return { view: queueView.entries.get(entry.id) ?? this.terminalView(entry, queueView), queueView };
  }

  /** Public queue summary (7.2). `state` rules in design 7.2. */
  async publicSummary(tenantId: string, queue: Queue) {
    const tenant = await this.tenants.getById(tenantId);
    const branchName = await this.branchName(tenantId, queue.branchId);
    const state = queueState(queue);
    const base = {
      name: queue.name,
      businessName: tenant?.name ?? '',
      branchName,
      state,
      askService: queue.askService,
      askPartySize: queue.askPartySize,
      maxPartySize: queue.maxPartySize,
      phoneMode: queue.phoneMode,
      emailMode: queue.emailMode,
      defaultLocale: queue.defaultLocale,
    };
    if (state === 'closed') {
      return { ...base, services: [], waitingCount: 0, estimatedWaitMinutes: null, nowServing: null };
    }
    const view = await this.buildQueueView(tenantId, queue.id);
    const est = await this.estimateForNewJoiner(tenantId, queue);
    return {
      ...base,
      services: view.services.filter((s) => s.isActive).sort((a, b) => a.sortOrder - b.sortOrder).map((s) => ({ id: s.id, name: s.name })),
      waitingCount: view.snapshot.stats.waitingCount,
      estimatedWaitMinutes: est.etaMinutes,
      nowServing: view.nowServing,
    };
  }

  private async branchName(tenantId: string, branchId: string): Promise<string> {
    return (await this.branches.findById(tenantId, branchId))?.name ?? '';
  }
}
