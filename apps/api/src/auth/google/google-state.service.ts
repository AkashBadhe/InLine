import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'crypto';
import { sha256Hex } from '../../common/util/token';

export const GOOGLE_NONCE_COOKIE = 'g_oauth_nonce';
const PURPOSE = 'google-oauth';
const STATE_TTL = '10m';

export function googleNonceCookieOptions() {
  return {
    httpOnly: true,
    // The return trip from Google is a cross-site navigation, so 'strict' would drop the cookie.
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/api/auth/google',
    maxAge: 10 * 60 * 1000,
  };
}

/**
 * Stateless CSRF protection for the OAuth round trip: the `state` is a short-lived signed JWT that
 * carries the hash of a nonce kept in an httpOnly cookie. Both must match in the callback.
 */
@Injectable()
export class GoogleStateService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  create(): { state: string; nonce: string } {
    const nonce = randomBytes(32).toString('base64url');
    const state = this.jwt.sign(
      { n: sha256Hex(nonce), purpose: PURPOSE },
      { secret: this.config.get<string>('jwt.secret'), expiresIn: STATE_TTL },
    );
    return { state, nonce };
  }

  verify(state: unknown, nonce: unknown): boolean {
    if (typeof state !== 'string' || typeof nonce !== 'string' || !state || !nonce) return false;
    try {
      const payload: any = this.jwt.verify(state, {
        secret: this.config.get<string>('jwt.secret'),
        algorithms: ['HS256'],
      });
      return payload?.purpose === PURPOSE && payload.n === sha256Hex(nonce);
    } catch {
      return false;
    }
  }
}
