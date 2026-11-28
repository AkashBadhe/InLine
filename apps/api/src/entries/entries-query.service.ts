import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Document } from 'mongodb';
import { QueueEntry } from './queue-entry.entity';
import { entryDto } from './entry-view';
import { ListEntriesQuery } from './entries.dto';
import { Queue } from '../queue/queue.entity';
import { TenantRepository } from '../tenant/tenant.repository';
import { badRequest, ErrorCodes, notFound } from '../common/error-codes';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';
import { normalizePhone } from '../common/util/phone';
import { zonedDayEnd, zonedDayStart } from '../common/util/business-date';

const STATUSES = ['waiting', 'called', 'serving', 'served', 'cancelled', 'skipped', 'no_show'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

@Injectable()
export class EntriesQueryService {
  constructor(
    private readonly config: ConfigService,
    private readonly tenants: TenantRepository,
    @InjectTenantRepo(Queue) private readonly queues: TenantScopedRepository<Queue>,
    @InjectTenantRepo(QueueEntry) private readonly entries: TenantScopedRepository<QueueEntry>,
  ) {}

  /** History and search within one queue (bounded by tenantId, queueId and the date range). */
  async list(tenantId: string, queueId: string, q: ListEntriesQuery) {
    await this.queues.getById(tenantId, queueId);
    const tenant = await this.tenants.getById(tenantId);
    if (!tenant) throw notFound();

    const where: Document = { queueId };

    if (q.status) {
      const list = q.status.split(',').map((s) => s.trim()).filter(Boolean);
      if (list.some((s) => !STATUSES.includes(s))) throw badRequest(ErrorCodes.VALIDATION, 'Unknown status');
      where.status = { $in: list };
    }
    const joined: Document = {};
    if (q.from) {
      if (!DATE.test(q.from)) throw badRequest(ErrorCodes.VALIDATION, 'from must be YYYY-MM-DD');
      joined.$gte = zonedDayStart(q.from, tenant.timezone);
    }
    if (q.to) {
      if (!DATE.test(q.to)) throw badRequest(ErrorCodes.VALIDATION, 'to must be YYYY-MM-DD');
      joined.$lt = zonedDayEnd(q.to, tenant.timezone);
    }
    if (Object.keys(joined).length) where.joinedAt = joined;

    const term = q.search?.trim();
    if (term) {
      const phone = normalizePhone(term, this.config.get<string>('i18n.defaultPhoneCountryCode'));
      if (phone) {
        where.phone = phone;
      } else {
        const re = new RegExp(escapeRegex(term), 'i'); // ILIKE '%term%'
        where.$or = [{ name: re }, { displayCode: re }];
      }
    }

    const filter = this.entries.filter(tenantId, where);
    const [docs, total] = await Promise.all([
      this.entries.collection
        .find(filter)
        .sort({ joinedAt: -1, _id: 1 })
        .skip(q.offset ?? 0)
        .limit(Math.min(q.limit ?? 50, 200))
        .toArray(),
      this.entries.collection.countDocuments(filter),
    ]);
    return { items: docs.map((d) => entryDto(this.entries.hydrate(d) as QueueEntry)), total };
  }
}
