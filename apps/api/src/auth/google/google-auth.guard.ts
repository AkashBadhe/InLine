import { ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthGuard } from '@nestjs/passport';
import { CodedException, ErrorCodes } from '../../common/error-codes';
import { GOOGLE_NONCE_COOKIE, GoogleStateService, googleNonceCookieOptions } from './google-state.service';
import { GoogleErrorCode } from './google.types';

@Injectable()
export class GoogleAuthGuard extends AuthGuard('google') {
  constructor(
    private readonly config: ConfigService,
    private readonly states: GoogleStateService,
  ) {
    super();
  }

  private loginRedirect(code: GoogleErrorCode): string {
    return `${this.config.get<string>('publicWebUrl')}/login?error=${code}`;
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const http = ctx.switchToHttp();
    const req = http.getRequest();
    const res = http.getResponse();
    const isCallback = typeof req.path === 'string' && req.path.endsWith('/callback');

    if (!this.config.get<boolean>('google.enabled')) {
      if (isCallback) {
        res.redirect(302, this.loginRedirect('google_not_configured'));
        return false;
      }
      throw new CodedException(HttpStatus.SERVICE_UNAVAILABLE, ErrorCodes.GOOGLE_NOT_CONFIGURED, 'Google sign-in is not configured');
    }

    if (isCallback) {
      const nonce = req.cookies?.[GOOGLE_NONCE_COOKIE];
      res.clearCookie(GOOGLE_NONCE_COOKIE, { ...googleNonceCookieOptions(), maxAge: undefined });
      if (req.query?.error) {
        res.redirect(302, this.loginRedirect(req.query.error === 'access_denied' ? 'google_denied' : 'oauth_failed'));
        return false;
      }
      if (!this.states.verify(req.query?.state, nonce)) {
        res.redirect(302, this.loginRedirect('invalid_state'));
        return false;
      }
    } else {
      const { state, nonce } = this.states.create();
      res.cookie(GOOGLE_NONCE_COOKIE, nonce, googleNonceCookieOptions());
      req.googleState = state;
    }

    try {
      return (await super.canActivate(ctx)) as boolean;
    } catch {
      // Token exchange or profile fetch failed: let the controller redirect with a safe code.
      req.user = null;
      return true;
    }
  }

  getAuthenticateOptions(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    return req.googleState ? { state: req.googleState } : {};
  }

  handleRequest(_err: unknown, user: any) {
    return user || null;
  }
}
