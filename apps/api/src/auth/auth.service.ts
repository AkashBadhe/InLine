import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { DataSource, IsNull } from '../database/odm';
import * as bcrypt from 'bcrypt';
import { randomUUID, timingSafeEqual } from 'crypto';
import { AuthLookup } from './auth-lookup.resolver';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { decideRefresh } from './refresh-decision';
import { Clock } from '../common/clock/clock';
import { CodedException, conflict, ErrorCodes, notFound } from '../common/error-codes';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';
import { pgConstraint, pgErrorCode, runInTransaction } from '../common/tx/run-in-transaction';
import { isReservedSlug, slugCandidate, slugify } from '../common/util/slug';
import { assertLocale, assertPassword, assertTimezone } from '../common/util/input-validation';
import { sha256Hex } from '../common/util/token';
import { Branch } from '../branch/branch.entity';
import { NotificationSetting } from '../tenant/notification-setting.entity';
import { TenantRepository } from '../tenant/tenant.repository';
import { RefreshToken } from '../user/refresh-token.entity';
import { User, UserProvider } from '../user/user.entity';

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  refreshMaxAgeMs: number;
}

/** Thrown on refresh failure; `clearCookie` tells the controller whether to clear the cookie. */
export class RefreshFailure extends CodedException {
  constructor(public readonly clearCookie: boolean) {
    super(401, ErrorCodes.INVALID_REFRESH, 'Invalid refresh token');
  }
}

const DUMMY_HASH = '$2b$10$CwTycUXWue0Thq9StjUM0uJ8.2m4yUo1qQ0bY7r0WJ9Qz5r0ZQ1uK';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly ds: DataSource,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly lookup: AuthLookup,
    private readonly clock: Clock,
    private readonly tenants: TenantRepository,
    @InjectTenantRepo(User) private readonly users: TenantScopedRepository<User>,
    @InjectTenantRepo(Branch) private readonly branches: TenantScopedRepository<Branch>,
    @InjectTenantRepo(NotificationSetting) private readonly settings: TenantScopedRepository<NotificationSetting>,
    @InjectTenantRepo(RefreshToken) private readonly refreshTokens: TenantScopedRepository<RefreshToken>,
  ) {}

  // ---------- registration ----------

  async register(dto: RegisterDto) {
    const timezone = dto.timezone ?? 'Asia/Kolkata';
    const locale = dto.locale ?? this.config.get<string>('i18n.defaultLocale');
    assertPassword(dto.password);
    assertTimezone(timezone);
    assertLocale(locale, this.config.get<string[]>('i18n.supportedLocales'));
    const hash = await bcrypt.hash(dto.password, this.config.get<number>('security.bcryptRounds'));

    const user = await this.createTenantWithOwner({
      businessName: dto.businessName,
      ownerName: dto.ownerName,
      email: dto.email,
      passwordHash: hash,
      timezone,
      locale,
    });
    const tokens = await this.issueTokens(user, randomUUID());
    return { user: await this.profile(user), tokens };
  }

  /**
   * Creates a tenant with its default settings and "Main" branch plus the owner user, in one
   * transaction. Shared by email registration and Google sign-up.
   */
  async createTenantWithOwner(input: {
    businessName: string;
    ownerName: string;
    email: string;
    passwordHash: string;
    timezone: string;
    locale: string;
    provider?: UserProvider;
    providerId?: string | null;
    emailVerified?: boolean;
  }): Promise<User> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        return await runInTransaction(this.ds, async (manager) => {
          const slug = await this.freeTenantSlug(manager, input.businessName);
          const tenant = await this.tenants.insert(manager, {
            name: input.businessName,
            slug,
            timezone: input.timezone,
            defaultLocale: input.locale,
            contactEmail: input.email,
          });
          await this.settings.withManager(manager).save(
            tenant.id,
            this.settings.create(tenant.id, {}),
          );
          await this.branches.withManager(manager).save(tenant.id, this.branches.create(tenant.id, { name: 'Main' }));
          const repo = this.users.withManager(manager);
          return repo.save(
            tenant.id,
            repo.create(tenant.id, {
              email: input.email,
              passwordHash: input.passwordHash,
              name: input.ownerName,
              role: 'owner',
              provider: input.provider ?? 'local',
              providerId: input.providerId ?? null,
              emailVerified: input.emailVerified ?? false,
            }),
          );
        });
      } catch (err) {
        const constraint = pgConstraint(err);
        if (pgErrorCode(err) === '23505') {
          if (constraint === 'UQ_app_user_email_lower') throw conflict(ErrorCodes.EMAIL_TAKEN, 'Email is already registered');
          if (constraint === 'UQ_tenant_slug') {
            lastError = err;
            continue;
          }
        }
        throw err;
      }
    }
    void lastError;
    throw conflict(ErrorCodes.SLUG_TAKEN, 'Could not allocate a unique business address, please retry');
  }

  private async freeTenantSlug(manager: any, name: string): Promise<string> {
    let base = slugify(name);
    if (isReservedSlug(base)) base = `${base}-biz`;
    for (let i = 1; i <= 20; i++) {
      const candidate = slugCandidate(base, i);
      if (!(await this.tenants.slugExists(manager, candidate))) return candidate;
    }
    throw conflict(ErrorCodes.SLUG_TAKEN, 'Business address is taken');
  }

  // ---------- login ----------

  async login(dto: LoginDto) {
    const user = await this.lookup.userByEmail(dto.email);
    const ok = await bcrypt.compare(dto.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) {
      this.logger.warn('Login failed');
      throw new CodedException(401, ErrorCodes.INVALID_CREDENTIALS, 'Invalid email or password');
    }
    if (!user.isActive) {
      this.logger.warn('Login attempt on a disabled account');
      throw new CodedException(403, ErrorCodes.ACCOUNT_DISABLED, 'Account is disabled');
    }
    await this.users.update(user.tenantId, user.id, { lastLoginAt: this.clock.now() });
    const tokens = await this.issueTokens(user, randomUUID());
    return { user: await this.profile(user), tokens };
  }

  // ---------- refresh / logout ----------

  async refresh(cookieToken: string | undefined): Promise<{ user: any; tokens: IssuedTokens }> {
    if (!cookieToken) throw new RefreshFailure(true);
    let payload: { sub: string; tenantId: string; jti: string; fam: string };
    try {
      payload = await this.jwt.verifyAsync(cookieToken, { secret: this.config.get<string>('jwt.refreshSecret') });
    } catch {
      throw new RefreshFailure(true);
    }
    const row = await this.lookup.refreshTokenById(payload.jti);
    if (!row || row.tenantId !== payload.tenantId || !this.hashMatches(cookieToken, row.tokenHash)) {
      throw new RefreshFailure(true);
    }

    const graceSeconds = this.config.get<number>('jwt.refreshReuseGraceSeconds');
    type Outcome = { kind: 'ok'; user: User } | { kind: 'fail'; clear: boolean; revokeFamily: boolean };
    const outcome = await runInTransaction(this.ds, async (manager): Promise<Outcome> => {
      const repo = this.refreshTokens.withManager(manager);
      const locked = await repo.findOne(row.tenantId, {
        where: { id: row.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked) return { kind: 'fail', clear: true, revokeFamily: false };
      const now = this.clock.now();
      const decision = decideRefresh(locked, now, graceSeconds);
      if (decision === 'grace') return { kind: 'fail', clear: false, revokeFamily: false };
      if (decision === 'reuse') return { kind: 'fail', clear: true, revokeFamily: true };
      if (decision === 'expired') return { kind: 'fail', clear: true, revokeFamily: false };
      const user = await this.users.withManager(manager).findById(locked.tenantId, locked.userId);
      if (!user || !user.isActive) return { kind: 'fail', clear: true, revokeFamily: false };
      locked.revokedAt = now;
      await repo.save(locked.tenantId, locked);
      return { kind: 'ok', user };
    });

    if (outcome.kind === 'fail') {
      if (outcome.revokeFamily) {
        this.logger.warn('Refresh token reuse detected, revoking token family');
        await this.revokeFamily(row.tenantId, row.familyId);
      }
      throw new RefreshFailure(outcome.clear);
    }
    const tokens = await this.issueTokens(outcome.user, row.familyId);
    return { user: await this.profile(outcome.user), tokens };
  }

  async logout(cookieToken: string | undefined): Promise<void> {
    if (!cookieToken) return;
    try {
      const payload: any = await this.jwt.verifyAsync(cookieToken, {
        secret: this.config.get<string>('jwt.refreshSecret'),
      });
      const row = await this.lookup.refreshTokenById(payload.jti);
      if (row && row.tenantId === payload.tenantId && !row.revokedAt) {
        await this.refreshTokens.update(row.tenantId, row.id, { revokedAt: this.clock.now() });
      }
    } catch {
      // always succeed
    }
  }

  async revokeAllForUser(tenantId: string, userId: string): Promise<void> {
    await this.refreshTokens.updateMany(tenantId, { userId, revokedAt: IsNull() }, { revokedAt: this.clock.now() });
  }

  private async revokeFamily(tenantId: string, familyId: string): Promise<void> {
    await this.refreshTokens.updateMany(tenantId, { familyId, revokedAt: IsNull() }, { revokedAt: this.clock.now() });
  }

  // ---------- profile ----------

  async profile(user: User) {
    const tenant = await this.tenants.getById(user.tenantId);
    if (!tenant) throw notFound();
    return {
      id: user.id,
      tenantId: user.tenantId,
      email: user.email,
      name: user.name,
      role: user.role,
      tenant: { id: tenant.id, name: tenant.name, timezone: tenant.timezone, defaultLocale: tenant.defaultLocale },
    };
  }

  async me(tenantId: string, userId: string) {
    return this.profile(await this.users.getById(tenantId, userId));
  }

  // ---------- tokens ----------

  private hashMatches(token: string, storedHex: string): boolean {
    const a = Buffer.from(sha256Hex(token), 'hex');
    const b = Buffer.from((storedHex ?? '').trim(), 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  }

  async issueTokens(user: User, familyId: string): Promise<IssuedTokens> {
    const accessToken = await this.jwt.signAsync(
      { sub: user.id, tenantId: user.tenantId, role: user.role, email: user.email },
      { secret: this.config.get<string>('jwt.secret'), expiresIn: this.config.get<string>('jwt.accessTokenExpiry') },
    );
    const jti = randomUUID();
    const expiry = this.config.get<string>('jwt.refreshTokenExpiry');
    const refreshToken = await this.jwt.signAsync(
      { sub: user.id, tenantId: user.tenantId, jti, fam: familyId },
      { secret: this.config.get<string>('jwt.refreshSecret'), expiresIn: expiry },
    );
    const decoded: any = this.jwt.decode(refreshToken);
    const expiresAt = new Date(decoded.exp * 1000);
    await this.refreshTokens.save(
      user.tenantId,
      this.refreshTokens.create(user.tenantId, {
        id: jti,
        userId: user.id,
        familyId,
        tokenHash: sha256Hex(refreshToken),
        expiresAt,
      }),
    );
    return {
      accessToken,
      refreshToken,
      refreshMaxAgeMs: Math.max(expiresAt.getTime() - this.clock.now().getTime(), 1000),
    };
  }
}
