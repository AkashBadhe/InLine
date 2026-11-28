import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { InjectTenantRepo } from '../../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../../common/tenancy/tenant-scoped.repository';
import { User } from '../../user/user.entity';
import { AuthenticatedUser } from '../auth-user';

export interface AccessPayload {
  sub: string;
  tenantId: string;
  role: string;
  email: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    @InjectTenantRepo(User) private readonly users: TenantScopedRepository<User>,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get<string>('jwt.secret'),
    });
  }

  /** Loads the user from the database on every request: role changes and deactivation apply immediately. */
  async validate(payload: AccessPayload): Promise<AuthenticatedUser | false> {
    if (!payload?.sub || !payload?.tenantId) return false;
    const user = await this.users.findById(payload.tenantId, payload.sub);
    if (!user || !user.isActive || user.tenantId !== payload.tenantId) return false;
    return { userId: user.id, tenantId: user.tenantId, role: user.role, email: user.email };
  }
}
