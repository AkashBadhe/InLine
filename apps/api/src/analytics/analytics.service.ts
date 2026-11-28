import { Injectable } from '@nestjs/common';
import { DataSource } from '../database/odm';
import * as sql from './analytics.queries';
import { AnalyticsQuery } from './analytics.controller';
import { Branch } from '../branch/branch.entity';
import { Queue } from '../queue/queue.entity';
import { TenantRepository } from '../tenant/tenant.repository';
import { Clock } from '../common/clock/clock';
import { badRequest, ErrorCodes, notFound } from '../common/error-codes';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';
import { businessDate } from '../common/util/business-date';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const toMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly ds: DataSource,
    private readonly clock: Clock,
    private readonly tenants: TenantRepository,
    @InjectTenantRepo(Queue) private readonly queues: TenantScopedRepository<Queue>,
    @InjectTenantRepo(Branch) private readonly branches: TenantScopedRepository<Branch>,
  ) {}

  /** Validates the range and verifies queue/branch ownership (404 for other tenants). */
  private async filter(tenantId: string, q: AnalyticsQuery): Promise<sql.RangeFilter> {
    const tenant = await this.tenants.getById(tenantId);
    if (!tenant) throw notFound();
    const today = businessDate(this.clock.now(), tenant.timezone);
    const to = q.to ?? today;
    const from = q.from ?? fromMs(toMs(to) - 6 * DAY_MS);
    if (!DATE.test(from) || !DATE.test(to) || Number.isNaN(toMs(from)) || Number.isNaN(toMs(to))) {
      throw badRequest(ErrorCodes.VALIDATION, 'from and to must be YYYY-MM-DD');
    }
    if (toMs(from) > toMs(to)) throw badRequest(ErrorCodes.VALIDATION, 'from must not be after to');
    if ((toMs(to) - toMs(from)) / DAY_MS + 1 > 366) throw badRequest(ErrorCodes.RANGE_TOO_LARGE, 'Range is limited to 366 days');
    if (q.queueId) await this.queues.getById(tenantId, q.queueId);
    if (q.branchId) await this.branches.getById(tenantId, q.branchId);
    return { from, to, timezone: tenant.timezone, queueId: q.queueId, branchId: q.branchId };
  }

  private rates(r: sql.SummaryRow) {
    return {
      joined: r.joined,
      served: r.served,
      avgWaitMin: r.avgWaitMin,
      avgServiceMin: r.avgServiceMin,
      abandoned: r.abandoned,
      noShows: r.noShows,
      abandonmentRate: r.joined ? r.abandoned / r.joined : null,
      noShowRate: r.joined ? r.noShows / r.joined : null,
    };
  }

  async summary(tenantId: string, q: AnalyticsQuery) {
    const f = await this.filter(tenantId, q);
    if (!q.groupBy) {
      const [row] = await sql.summary(this.ds, tenantId, f);
      return { from: f.from, to: f.to, ...this.rates(row ?? { groupId: null, joined: 0, served: 0, avgWaitMin: null, avgServiceMin: null, abandoned: 0, noShows: 0 }) };
    }
    const rows = await sql.summary(this.ds, tenantId, f, q.groupBy);
    const names = new Map<string, string>();
    if (q.groupBy === 'queue') (await this.queues.find(tenantId)).forEach((x) => names.set(x.id, x.name));
    else (await this.branches.find(tenantId)).forEach((x) => names.set(x.id, x.name));
    return {
      from: f.from,
      to: f.to,
      groups: rows.map((r) => ({ id: r.groupId, name: names.get(r.groupId) ?? null, ...this.rates(r) })),
    };
  }

  async hourly(tenantId: string, q: AnalyticsQuery) {
    const f = await this.filter(tenantId, q);
    const rows = await sql.hourly(this.ds, tenantId, f);
    const byHour = new Map<number, { joined: number; avgWaitMin: number | null }>(
      rows.map((r: { hour: number; joined: number; avgWaitMin: number | null }) => [r.hour, r] as [number, any]),
    );
    const buckets = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      joined: byHour.get(hour)?.joined ?? 0,
      avgWaitMin: byHour.get(hour)?.avgWaitMin ?? null,
    }));
    const max = Math.max(...buckets.map((b) => b.joined));
    return { from: f.from, to: f.to, timezone: f.timezone, buckets, peakHour: max > 0 ? buckets.find((b) => b.joined === max).hour : null };
  }

  async daily(tenantId: string, q: AnalyticsQuery) {
    const f = await this.filter(tenantId, q);
    return { from: f.from, to: f.to, days: await sql.daily(this.ds, tenantId, f) };
  }
}
