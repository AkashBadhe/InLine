import { Inject, Provider } from '@nestjs/common';
import { getRepositoryToken } from '../../database/odm.module';
import { Repository } from '../../database/odm';
import { TenantScopedRepository } from './tenant-scoped.repository';

export const tenantRepoToken = (entity: Function): string => `TENANT_REPO_${entity.name}`;

/** Registers TenantScopedRepository<Entity> under its injection token. */
export function provideTenantRepo(entity: Function): Provider {
  return {
    provide: tenantRepoToken(entity),
    useFactory: (repo: Repository<any>) => new TenantScopedRepository(repo),
    inject: [getRepositoryToken(entity)],
  };
}

export const InjectTenantRepo = (entity: Function) => Inject(tenantRepoToken(entity));
