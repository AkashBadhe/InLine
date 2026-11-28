import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CatalogService } from './catalog-service.entity';
import { Queue } from './queue.entity';
import { CreateServiceDto, UpdateServiceDto } from './queue.dto';
import { QueueEntry } from '../entries/queue-entry.entity';
import { conflict, ErrorCodes } from '../common/error-codes';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';
import { pgConstraint, pgErrorCode } from '../common/tx/run-in-transaction';

@Injectable()
export class ServiceCatalogService {
  constructor(
    private readonly config: ConfigService,
    @InjectTenantRepo(CatalogService) private readonly services: TenantScopedRepository<CatalogService>,
    @InjectTenantRepo(Queue) private readonly queues: TenantScopedRepository<Queue>,
    @InjectTenantRepo(QueueEntry) private readonly entries: TenantScopedRepository<QueueEntry>,
  ) {}

  async list(tenantId: string, queueId: string) {
    await this.queues.getById(tenantId, queueId);
    return this.services.find(tenantId, { where: { queueId, isActive: true }, order: { sortOrder: 'ASC', name: 'ASC' } });
  }

  async create(tenantId: string, queueId: string, dto: CreateServiceDto) {
    await this.queues.getById(tenantId, queueId);
    if ((await this.services.count(tenantId, { queueId, isActive: true })) >= this.config.get<number>('limits.servicesPerQueue')) {
      throw conflict(ErrorCodes.LIMIT_REACHED, 'Service limit reached');
    }
    return this.persist(tenantId, () =>
      this.services.save(
        tenantId,
        this.services.create(tenantId, {
          queueId,
          name: dto.name,
          durationMinutes: dto.durationMinutes ?? null,
          sortOrder: dto.sortOrder ?? 0,
        }),
      ),
    );
  }

  async update(tenantId: string, id: string, dto: UpdateServiceDto) {
    const s = await this.services.getById(tenantId, id);
    Object.assign(s, dto);
    return this.persist(tenantId, () => this.services.save(tenantId, s));
  }

  /** Referenced by entries -> archived, otherwise hard delete. */
  async remove(tenantId: string, id: string) {
    const s = await this.services.getById(tenantId, id);
    if ((await this.entries.count(tenantId, { serviceId: id })) > 0) {
      s.isActive = false;
      await this.services.save(tenantId, s);
      return { archived: true };
    }
    await this.services.remove(tenantId, id);
    return { deleted: true };
  }

  private async persist<T>(_tenantId: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (pgErrorCode(err) === '23505' && pgConstraint(err) === 'UQ_service_name_active') {
        throw conflict(ErrorCodes.NAME_TAKEN, 'A service with this name already exists');
      }
      throw err;
    }
  }
}
