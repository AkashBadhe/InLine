import { Body, Controller, Get, HttpCode, Logger, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleAuthGuard } from './google/google-auth.guard';
import { GoogleAccountService } from './google/google-account.service';
import { GoogleProfile, GoogleSignInError } from './google/google.types';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { AuthService, IssuedTokens, RefreshFailure } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from './auth-user';
import { limitOf } from '../common/throttle-limits';

const COOKIE = 'refreshToken';

export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/api/auth',
  };
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly auth: AuthService,
    private readonly google: GoogleAccountService,
    private readonly config: ConfigService,
  ) {}

  private setCookie(res: Response, t: IssuedTokens) {
    res.cookie(COOKIE, t.refreshToken, { ...cookieOptions(), maxAge: t.refreshMaxAgeMs });
  }

  @Public()
  @Throttle(limitOf(5))
  @Post('register')
  async register(@Body() dto: RegisterDto, @Res({ passthrough: true }) res: Response) {
    const { user, tokens } = await this.auth.register(dto);
    this.setCookie(res, tokens);
    return { message: 'Registered', data: { user, accessToken: tokens.accessToken } };
  }

  @Public()
  @Throttle(limitOf(10))
  @HttpCode(200)
  @Post('login')
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const { user, tokens } = await this.auth.login(dto);
    this.setCookie(res, tokens);
    return { message: 'Logged in', data: { user, accessToken: tokens.accessToken } };
  }

  /** Starts the Google flow. The guard redirects to Google (or answers 503 when not configured). */
  @Public()
  @Throttle(limitOf(20))
  @UseGuards(GoogleAuthGuard)
  @Get('google')
  googleStart() {
    // never reached: the guard redirects
  }

  @Public()
  @Throttle(limitOf(20))
  @UseGuards(GoogleAuthGuard)
  @Get('google/callback')
  async googleCallback(@Req() req: Request, @Res() res: Response) {
    const web = this.config.get<string>('publicWebUrl');
    const fail = (code: string) => res.redirect(302, `${web}/login?error=${code}`);
    const profile = req.user as GoogleProfile | null;
    if (!profile) return fail('oauth_failed');
    try {
      const { tokens } = await this.google.signIn(profile);
      this.setCookie(res, tokens);
      return res.redirect(302, `${web}/auth/callback`);
    } catch (err) {
      if (err instanceof GoogleSignInError) return fail(err.code);
      this.logger.warn('Google sign-in failed');
      return fail('oauth_failed');
    }
  }

  @Public()
  @HttpCode(200)
  @Post('refresh')
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      const { user, tokens } = await this.auth.refresh(req.cookies?.[COOKIE]);
      this.setCookie(res, tokens);
      return { message: 'Refreshed', data: { user, accessToken: tokens.accessToken } };
    } catch (err) {
      if (err instanceof RefreshFailure && err.clearCookie) res.clearCookie(COOKIE, cookieOptions());
      throw err;
    }
  }

  @Public()
  @HttpCode(200)
  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[COOKIE]);
    res.clearCookie(COOKIE, cookieOptions());
    return { message: 'Logged out', data: null };
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.auth.me(user.tenantId, user.userId);
  }
}
