import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Profile, Strategy } from 'passport-google-oauth20';
import { GoogleProfile } from './google.types';

/**
 * Always registered so the app boots without Google credentials (the Strategy constructor throws on an
 * empty clientID). When not configured the guard rejects requests before this strategy is used.
 */
@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor(config: ConfigService) {
    const g = config.get<{ enabled: boolean; clientId: string; clientSecret: string; callbackUrl: string }>('google');
    super({
      clientID: g?.enabled ? g.clientId : 'unconfigured',
      clientSecret: g?.enabled ? g.clientSecret : 'unconfigured',
      callbackURL: g?.enabled ? g.callbackUrl : 'http://localhost/unconfigured',
      scope: ['openid', 'email', 'profile'],
    });
  }

  validate(_accessToken: string, _refreshToken: string, profile: Profile): GoogleProfile {
    const first = profile.emails?.[0] as { value?: string; verified?: boolean | string } | undefined;
    const json: any = (profile as any)._json ?? {};
    const verifiedRaw = first?.verified ?? json.email_verified;
    return {
      sub: profile.id,
      email: (first?.value ?? json.email ?? '').trim(),
      emailVerified: verifiedRaw === true || verifiedRaw === 'true',
      displayName: (profile.displayName ?? '').trim(),
      givenName: (profile.name?.givenName ?? '').trim(),
    };
  }
}
