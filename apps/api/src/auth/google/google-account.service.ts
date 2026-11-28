import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { randomBytes, randomUUID } from 'crypto';
import { AuthLookup } from '../auth-lookup.resolver';
import { AuthService, IssuedTokens } from '../auth.service';
import { Clock } from '../../common/clock/clock';
import { CodedException, ErrorCodes } from '../../common/error-codes';
import { InjectTenantRepo } from '../../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../../common/tenancy/tenant-scoped.repository';
import { User } from '../../user/user.entity';
import { GoogleProfile, GoogleSignInError } from './google.types';

/**
 * Resolves a verified Google identity to an InLine user.
 *
 * Account-linking decision: Google only asserts an email when `email_verified` is true, which proves the
 * person controls that mailbox, so an existing account with the same email is linked (provider_id set,
 * email_verified = true) instead of creating a duplicate. Local registration does not verify email, so
 * a squatter could have pre-registered a victim's address with a password of their own. To limit that,
 * when we link an account whose email was NOT yet verified, all of its refresh tokens are revoked so
 * any session the squatter holds dies, and its password hash is replaced with a random one so the squatter
 * cannot log in again. That user becomes Google-only (no reset flow exists). Accounts whose email was
 * already verified keep their password.
 *
 * Staff invitations: the project has no invitation model (staff are created directly with a password
 * by StaffService), so "accept pending invite" is intentionally not implemented.
 */
@Injectable()
export class GoogleAccountService {
  private readonly logger = new Logger(GoogleAccountService.name);

  constructor(
    private readonly lookup: AuthLookup,
    private readonly auth: AuthService,
    private readonly config: ConfigService,
    private readonly clock: Clock,
    @InjectTenantRepo(User) private readonly users: TenantScopedRepository<User>,
  ) {}

  async signIn(profile: GoogleProfile): Promise<{ user: User; tokens: IssuedTokens }> {
    if (!profile?.sub || !profile.email || !profile.emailVerified) {
      throw new GoogleSignInError('email_not_verified');
    }

    let existing = await this.findExisting(profile);
    let user: User;
    if (existing) {
      user = await this.signInExisting(existing, profile);
    } else {
      try {
        user = await this.createNew(profile);
      } catch (err) {
        // Lost a race with a concurrent sign-up for the same email: treat as existing.
        if (err instanceof CodedException && err.code === ErrorCodes.EMAIL_TAKEN) {
          existing = await this.findExisting(profile);
          if (!existing) throw err;
          user = await this.signInExisting(existing, profile);
        } else {
          throw err;
        }
      }
    }
    const tokens = await this.auth.issueTokens(user, randomUUID());
    return { user, tokens };
  }

  private async findExisting(profile: GoogleProfile): Promise<User | null> {
    return (await this.lookup.userByProvider('google', profile.sub)) ?? (await this.lookup.userByEmail(profile.email));
  }

  private async signInExisting(user: User, profile: GoogleProfile): Promise<User> {
    if (!user.isActive) {
      this.logger.warn('Google sign-in attempt on a disabled account');
      throw new GoogleSignInError('account_disabled');
    }
    if (user.providerId && user.providerId !== profile.sub) throw new GoogleSignInError('account_conflict');

    const wasVerified = user.emailVerified;
    const patch: Partial<User> = {
      providerId: profile.sub,
      emailVerified: true,
      lastLoginAt: this.clock.now(),
    };
    if (user.provider === 'local') patch.provider = 'google';
    // Unverified local account: whoever set its password may not be the mailbox owner, so replace it.
    if (!wasVerified) patch.passwordHash = await this.randomPasswordHash();
    await this.users.update(user.tenantId, user.id, patch);
    Object.assign(user, patch);
    if (!wasVerified) await this.auth.revokeAllForUser(user.tenantId, user.id);
    return user;
  }

  private randomPasswordHash(): Promise<string> {
    return bcrypt.hash(randomBytes(32).toString('hex'), this.config.get<number>('security.bcryptRounds'));
  }

  private async createNew(profile: GoogleProfile): Promise<User> {
    const first = (profile.givenName || profile.displayName.split(/\s+/)[0] || '').trim();
    const businessName = (first ? `${first}'s Business` : 'My Business').slice(0, 120);
    const ownerName = (profile.displayName || profile.email.split('@')[0]).slice(0, 120);
    const passwordHash = await this.randomPasswordHash();
    return this.auth.createTenantWithOwner({
      businessName,
      ownerName,
      email: profile.email,
      passwordHash,
      timezone: 'Asia/Kolkata',
      locale: this.config.get<string>('i18n.defaultLocale'),
      provider: 'google',
      providerId: profile.sub,
      emailVerified: true,
    });
  }
}
