import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Brackets } from 'typeorm';
import { QueueEntry } from './queue-entry.entity';
import { entryDto } from './entry-view';
import { ListEntriesQuery } from './entries.dto';
import { Queue } from '../queue/queue.entity';
import { TenantRepository } from '../tenant/tenant.repository';
import { badRequest, ErrorCodes, notFound } from '../common/error-codes';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';
import { normalizePhone } from '../common/util/phone';

const STATUSES = ['waiting', 'called', 'serving', 'served', 'cancelled', 'skipped', 'no_show'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

@Injectable()
export class EntriesQueryService {
  constructor(
    private readonly config: ConfigService,
    private readonly tenants: TenantRepository,
    @InjectTenantRepo(Queue) private readonly queues: TenantScopedRepository<Queue>,
    @InjectTenantRepo(QueueEntry) private readonly entries: TenantScopedRepository<QueueEntry>,
  ) {}

  /** History and search within one queue (bounded by tenant_id, queue_id and the date range). */
  async list(tenantId: string, queueId: string, q: ListEntriesQuery) {
    await this.queues.getById(tenantId, queueId);
    const tenant = await this.tenants.getById(tenantId);
    if (!tenant) throw notFound();

    const qb = this.entries.qb('e', tenantId).andWhere('e.queue_id = :queueId', { queueId });

    if (q.status) {
      const list = q.status.split(',').map((s) => s.trim()).filter(Boolean);
      if (list.some((s) => !STATUSES.includes(s))) throw badRequest(ErrorCodes.VALIDATION, 'Unknown status');
      qb.andWhere('e.status IN (:...statuses)', { statuses: list });
    }
    if (q.from) {
      if (!DATE.test(q.from)) throw badRequest(ErrorCodes.VALIDATION, 'from must be YYYY-MM-DD');
      qb.andWhere('e.joined_at >= (:from::date)::timestamp AT TIME ZONE :tz', { from: q.from, tz: tenant.timezone });
    }
    if (q.to) {
      if (!DATE.test(q.to)) throw badRequest(ErrorCodes.VALIDATION, 'to must be YYYY-MM-DD');
      qb.andWhere('e.joined_at < ((:to::date) + 1)::timestamp AT TIME ZONE :tz', { to: q.to, tz: tenant.timezone });
    }

    const term = q.search?.trim();
    if (term) {
      const phone = normalizePhone(term, this.config.get<string>('i18n.defaultPhoneCountryCode'));
      if (phone) {
        qb.andWhere('e.phone = :phone', { phone });
      } else {
        const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        qb.andWhere(new Brackets((b) => b.where('e.name ILIKE :like', { like }).orWhere('e.display_code ILIKE :like', { like })));
      }
    }

    const [rows, total] = await qb
      .orderBy('e.joinedAt', 'DESC')
      .addOrderBy('e.id', 'ASC')
      .take(Math.min(q.limit ?? 50, 200))
      .skip(q.offset ?? 0)
      .getManyAndCount();
    return { items: rows.map(entryDto), total };
  }
}
