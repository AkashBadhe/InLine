import { Injectable } from '@nestjs/common';
import { InjectRepository } from '../database/odm.module';
import { EntityManager, Repository } from '../database/odm';
import { Tenant } from './tenant.entity';

/** `tenant` is the root table, so access is by its own id (the caller's tenantId). */
@Injectable()
export class TenantRepository {
  constructor(@InjectRepository(Tenant) private readonly repo: Repository<Tenant>) {}

  getById(tenantId: string): Promise<Tenant | null> {
    return this.repo.findOne({ where: { id: tenantId } });
  }

  async slugExists(manager: EntityManager, slug: string): Promise<boolean> {
    return manager.getRepository(Tenant).exists({ where: { slug } });
  }

  async insert(manager: EntityManager, data: Partial<Tenant>): Promise<Tenant> {
    const repo = manager.getRepository(Tenant);
    return repo.save(repo.create(data));
  }

  async update(tenantId: string, patch: Partial<Tenant>): Promise<void> {
    const { id: _i, slug: _s, ...rest } = patch as any;
    await this.repo.update({ id: tenantId }, rest);
  }
}
