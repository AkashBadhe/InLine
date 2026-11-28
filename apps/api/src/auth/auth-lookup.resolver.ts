import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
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

  userByEmail(email: string): Promise<User | null> {
    return this.users
      .createQueryBuilder('u')
      .where('lower(u.email) = lower(:email)', { email })
      .getOne();
  }

  userByProvider(provider: string, providerId: string): Promise<User | null> {
    return this.users.findOne({ where: { provider: provider as any, providerId } });
  }

  refreshTokenById(jti: string): Promise<RefreshToken | null> {
    if (!isUuid(jti)) return Promise.resolve(null);
    return this.tokens.findOne({ where: { id: jti } });
  }
}
