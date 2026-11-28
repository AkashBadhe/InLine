import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from '../database/odm';
import { Queue } from './queue.entity';
import { CatalogService } from './catalog-service.entity';
import { Resource } from './resource.entity';
import { CreateQueueDto, UpdateQueueDto } from './queue.dto';
import { Branch } from '../branch/branch.entity';
import { QueueEntry } from '../entries/queue-entry.entity';
import { QueueLockRepository } from '../entries/queue-lock.repository';
import { StrategyRegistry } from '../engine';
import { JOB_QUEUE, JobQueue } from '../jobs/job-queue';
import { badRequest, conflict, ErrorCodes } from '../common/error-codes';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';
import { pgConstraint, pgErrorCode, runInTransaction } from '../common/tx/run-in-transaction';
import { assertLocale } from '../common/util/input-validation';
import { defaultTicketPrefix, isReservedSlug, isValidSlug, slugCandidate, slugify } from '../common/util/slug';

@Injectable()
export class QueueConfigService {
  constructor(
    private readonly ds: DataSource,
    private readonly config: ConfigService,
    private readonly strategies: StrategyRegistry,
    private readonly locks: QueueLockRepository,
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
    @InjectTenantRepo(Queue) private readonly queues: TenantScopedRepository<Queue>,
    @InjectTenantRepo(Branch) private readonly branches: TenantScopedRepository<Branch>,
    @InjectTenantRepo(CatalogService) private readonly services: TenantScopedRepository<CatalogService>,
    @InjectTenantRepo(Resource) private readonly resources: TenantScopedRepository<Resource>,
    @InjectTenantRepo(QueueEntry) private readonly entries: TenantScopedRepository<QueueEntry>,
  ) {}

  list(tenantId: string, branchId?: string) {
    return this.queues.find(tenantId, { where: branchId ? { branchId } : {}, order: { createdAt: 'ASC' } });
  }

  get(tenantId: string, id: string) {
    return this.queues.getById(tenantId, id);
  }

  private validateConfig(dto: Partial<CreateQueueDto & UpdateQueueDto>) {
    if (dto.strategyKey !== undefined && !this.strategies.has(dto.strategyKey)) {
      throw badRequest(ErrorCodes.STRATEGY_UNKNOWN, 'Unknown queue strategy');
    }
    if (dto.defaultLocale !== undefined) {
      assertLocale(dto.defaultLocale, this.config.get<string[]>('i18n.supportedLocales'));
    }
    if (dto.ticketPrefix !== undefined && !/^[A-Za-z]{1,4}$/.test(dto.ticketPrefix)) {
      throw badRequest(ErrorCodes.VALIDATION, 'Ticket prefix must be 1-4 letters');
    }
    if (dto.slug !== undefined) {
      if (isReservedSlug(dto.slug)) throw badRequest(ErrorCodes.SLUG_RESERVED, 'This address is reserved');
      if (!isValidSlug(dto.slug)) throw badRequest(ErrorCodes.VALIDATION, 'Slug must be 3-80 chars: a-z, 0-9 and hyphens');
    }
  }

  /** First free ticket prefix in the branch: derived from the name, then A-Z. */
  private async pickPrefix(tenantId: string, branchId: string, name: string): Promise<string> {
    const taken = new Set(
      (await this.queues.find(tenantId, { where: { branchId, isActive: true } })).map((q) => q.ticketPrefix),
    );
    const letters = (name ?? '').normalize('NFKD').replace(/[^A-Za-z]/g, '').toUpperCase();
    const candidates = [defaultTicketPrefix(name), ...letters.split(''), ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')];
    for (const c of candidates) if (!taken.has(c)) return c;
    throw conflict(ErrorCodes.PREFIX_TAKEN, 'No free ticket prefix in this branch');
  }

  private async assertPrefixFree(tenantId: string, branchId: string, prefix: string, exceptId?: string) {
    const rows = await this.queues.find(tenantId, { where: { branchId, ticketPrefix: prefix, isActive: true } });
    if (rows.some((r) => r.id !== exceptId)) throw conflict(ErrorCodes.PREFIX_TAKEN, 'Ticket prefix already used in this branch');
  }

  async create(tenantId: string, dto: CreateQueueDto) {
    this.validateConfig(dto);
    await this.branches.getById(tenantId, dto.branchId);
    if ((await this.queues.count(tenantId, { isActive: true })) >= this.config.get<number>('limits.queues')) {
      throw conflict(ErrorCodes.LIMIT_REACHED, 'Queue limit reached');
    }
    const prefix = dto.ticketPrefix
      ? dto.ticketPrefix.toUpperCase()
      : await this.pickPrefix(tenantId, dto.branchId, dto.name);
    if (dto.ticketPrefix) await this.assertPrefixFree(tenantId, dto.branchId, prefix);

    const { slug: _slug, ticketPrefix: _tp, branchId, name, ...rest } = dto;
    const values: Partial<Queue> = { ...rest, branchId, name, ticketPrefix: prefix };

    const supplied = dto.slug;
    let base = supplied ?? slugify(name);
    if (!supplied && isReservedSlug(base)) base = `${base}-queue`;
    const attempts = supplied ? 1 : 20;
    for (let i = 1; i <= attempts; i++) {
      const slug = supplied ? supplied : slugCandidate(base, i);
      try {
        return await this.queues.save(tenantId, this.queues.create(tenantId, { ...values, slug }));
      } catch (err) {
        if (pgErrorCode(err) === '23505') {
          const c = pgConstraint(err);
          if (c === 'UQ_queue_slug') continue;
          if (c === 'UQ_queue_prefix_active_branch') throw conflict(ErrorCodes.PREFIX_TAKEN, 'Ticket prefix already used in this branch');
        }
        throw err;
      }
    }
    throw conflict(ErrorCodes.SLUG_TAKEN, 'This address is already taken');
  }

  async update(tenantId: string, id: string, dto: UpdateQueueDto) {
    this.validateConfig(dto);
    const q = await this.queues.getById(tenantId, id);
    if (dto.ticketPrefix !== undefined) {
      const p = dto.ticketPrefix.toUpperCase();
      if (p !== q.ticketPrefix && (dto.isActive ?? q.isActive)) await this.assertPrefixFree(tenantId, q.branchId, p, q.id);
      q.ticketPrefix = p;
    }
    const { slug, ticketPrefix: _tp, ...rest } = dto;
    Object.assign(q, rest);
    if (slug !== undefined) q.slug = slug;
    try {
      return await this.queues.save(tenantId, q);
    } catch (err) {
      if (pgErrorCode(err) === '23505') {
        const c = pgConstraint(err);
        if (c === 'UQ_queue_slug') throw conflict(ErrorCodes.SLUG_TAKEN, 'This address is already taken');
        if (c === 'UQ_queue_prefix_active_branch') throw conflict(ErrorCodes.PREFIX_TAKEN, 'Ticket prefix already used in this branch');
      }
      throw err;
    }
  }

  /** Hard delete only when the queue never had an entry. */
  async remove(tenantId: string, id: string) {
    await this.queues.getById(tenantId, id);
    try {
      await runInTransaction(this.ds, async (manager) => {
        await this.locks.lockQueue(manager, tenantId, id);
        if ((await this.entries.withManager(manager).count(tenantId, { queueId: id })) > 0) {
          throw conflict(ErrorCodes.HAS_ENTRIES, 'Queue has entries, archive it instead (isActive=false)');
        }
        await this.jobs.cancelPendingByQueue(tenantId, id, manager);
        await this.locks.deleteCounters(manager, tenantId, id);
        await this.resources.withManager(manager).removeMany(tenantId, { queueId: id });
        await this.services.withManager(manager).removeMany(tenantId, { queueId: id });
        await this.queues.withManager(manager).remove(tenantId, id);
      });
    } catch (err) {
      if (pgErrorCode(err) === '23503') throw conflict(ErrorCodes.HAS_REFERENCES, 'Queue is still referenced');
      throw err;
    }
    return { deleted: true };
  }
}
