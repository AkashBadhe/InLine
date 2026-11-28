import { Injectable } from '@nestjs/common';
import { InjectRepository } from '../database/odm.module';
import { Repository } from '../database/odm';
import { User } from '../user/user.entity';
import { RefreshToken } from '../user/refresh-token.entity';
import { isUuid } from '../common/tenancy/tenant-scoped.repository';

/**
 * Pre-tenant lookups (the caller does not know the tenant yet). Each method returns
 * a single row or null: no lists, no writes. Callers take `row.tenantId` from the result.
 */
@Injectable()
export class AuthLookup {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(RefreshToken) private readonly tokens: Repository<RefreshToken>,
  ) {}

  /** Case-insensitive, using the same collation as the UQ_app_user_email_lower index. */
  async userByEmail(email: string): Promise<User | null> {
    const doc = await this.users.collection.findOne({ email }, { collation: { locale: 'en', strength: 2 } });
    return this.users.hydrate(doc);
  }

  userByProvider(provider: string, providerId: string): Promise<User | null> {
    return this.users.findOne({ where: { provider: provider as any, providerId } });
  }

  refreshTokenById(jti: string): Promise<RefreshToken | null> {
    if (!isUuid(jti)) return Promise.resolve(null);
    return this.tokens.findOne({ where: { id: jti } });
  }
}
