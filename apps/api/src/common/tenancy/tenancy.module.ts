import { Global, Module } from '@nestjs/common';
import { OdmModule } from '../../database/odm.module';
import { Tenant } from '../../tenant/tenant.entity';
import { NotificationSetting } from '../../tenant/notification-setting.entity';
import { Branch } from '../../branch/branch.entity';
import { User } from '../../user/user.entity';
import { RefreshToken } from '../../user/refresh-token.entity';
import { Queue } from '../../queue/queue.entity';
import { CatalogService } from '../../queue/catalog-service.entity';
import { Resource } from '../../queue/resource.entity';
import { QueueEntry } from '../../entries/queue-entry.entity';
import { PushSubscription } from '../../notifications/push-subscription.entity';
import { Notification } from '../../notifications/notification.entity';
import { provideTenantRepo, tenantRepoToken } from './provide-tenant-repo';

/** Tenant-scoped entities (all except `tenant` itself, counters, jobs and error logs). */
export const SCOPED_ENTITIES = [
  NotificationSetting,
  Branch,
  User,
  RefreshToken,
  Queue,
  CatalogService,
  Resource,
  QueueEntry,
  PushSubscription,
  Notification,
];

const features = OdmModule.forFeature([Tenant, ...SCOPED_ENTITIES]);

/**
 * Registers a TenantScopedRepository for every tenant-owned entity. Services inject these
 * (via @InjectTenantRepo) and never a raw Repository.
 */
@Global()
@Module({
  imports: [features],
  providers: SCOPED_ENTITIES.map((e) => provideTenantRepo(e)),
  exports: [features, ...SCOPED_ENTITIES.map((e) => tenantRepoToken(e))],
})
export class TenancyModule {}
