import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsNull } from '../database/odm';
import { Resource } from './resource.entity';
import { Queue } from './queue.entity';
import { CreateResourceDto, UpdateResourceDto } from './queue.dto';
import { QueueEntry } from '../entries/queue-entry.entity';
import { QueueEventsBus } from '../realtime/queue-events.bus';
import { Clock } from '../common/clock/clock';
import { conflict, ErrorCodes, notFound } from '../common/error-codes';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';
import { pgConstraint, pgErrorCode } from '../common/tx/run-in-transaction';

@Injectable()
export class ResourceService {
  constructor(
    private readonly config: ConfigService,
    private readonly clock: Clock,
    private readonly bus: QueueEventsBus,
    @InjectTenantRepo(Resource) private readonly resources: TenantScopedRepository<Resource>,
    @InjectTenantRepo(Queue) private readonly queues: TenantScopedRepository<Queue>,
    @InjectTenantRepo(QueueEntry) private readonly entries: TenantScopedRepository<QueueEntry>,
  ) {}

  /** Archived resources are excluded everywhere. */
  async list(tenantId: string, queueId: string) {
    await this.queues.getById(tenantId, queueId);
    return this.resources.find(tenantId, { where: { queueId, archivedAt: IsNull() }, order: { name: 'ASC' } });
  }

  private async getLive(tenantId: string, id: string): Promise<Resource> {
    const r = await this.resources.getById(tenantId, id);
    if (r.archivedAt) throw notFound();
    return r;
  }

  async create(tenantId: string, queueId: string, dto: CreateResourceDto) {
    await this.queues.getById(tenantId, queueId);
    const count = await this.resources.count(tenantId, { queueId, archivedAt: IsNull() });
    if (count >= this.config.get<number>('limits.resourcesPerQueue')) {
      throw conflict(ErrorCodes.LIMIT_REACHED, 'Resource limit reached');
    }
    const saved = await this.persist(() =>
      this.resources.save(
        tenantId,
        this.resources.create(tenantId, { queueId, name: dto.name, type: dto.type, capacity: dto.capacity ?? 1 }),
      ),
    );
    this.changed(tenantId, queueId);
    return saved;
  }

  async update(tenantId: string, id: string, dto: UpdateResourceDto) {
    const r = await this.getLive(tenantId, id);
    Object.assign(r, dto);
    const saved = await this.persist(() => this.resources.save(tenantId, r));
    this.changed(tenantId, r.queueId);
    return saved;
  }

  async setAvailability(tenantId: string, id: string, isActive: boolean) {
    const r = await this.getLive(tenantId, id);
    r.isActive = isActive;
    const saved = await this.resources.save(tenantId, r);
    this.changed(tenantId, r.queueId);
    return saved;
  }

  /** Referenced by entries -> archived (never reactivated), otherwise hard delete. */
  async remove(tenantId: string, id: string) {
    const r = await this.getLive(tenantId, id);
    let result: { archived: true } | { deleted: true };
    if ((await this.entries.count(tenantId, { resourceId: id })) > 0) {
      r.archivedAt = this.clock.now();
      r.isActive = false;
      await this.resources.save(tenantId, r);
      result = { archived: true };
    } else {
      await this.resources.remove(tenantId, id);
      result = { deleted: true };
    }
    this.changed(tenantId, r.queueId);
    return result;
  }

  private changed(tenantId: string, queueId: string) {
    this.bus.publish({ tenantId, queueId, entryIds: [] });
  }

  private async persist<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (pgErrorCode(err) === '23505' && pgConstraint(err) === 'UQ_resource_name_active') {
        throw conflict(ErrorCodes.NAME_TAKEN, 'A resource with this name already exists');
      }
      throw err;
    }
  }
}
