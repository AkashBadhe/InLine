import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Put, Res, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { PublicResolver } from './public.resolver';
import { PublicEntryService } from './public-entry.service';
import { LocaleDto, PushSubscriptionDto } from './public.dto';
import { PUBLIC_LIMITS } from './public-entry.throttler';
import { JoinDto } from '../entries/entries.dto';
import { EntryTokenService } from '../entries/entry-token.service';
import { QueueOperationsService } from '../entries/queue-operations.service';
import { QueueReadService } from '../entries/queue-read.service';
import { Public } from '../common/decorators/public.decorator';
import { CodedException, ErrorCodes, notFound } from '../common/error-codes';
import { isValidSlug } from '../common/util/slug';

@ApiTags('public')
@Public()
@Controller('public')
export class PublicController {
  constructor(
    private readonly config: ConfigService,
    private readonly resolver: PublicResolver,
    private readonly entries: PublicEntryService,
    private readonly ops: QueueOperationsService,
    private readonly read: QueueReadService,
    private readonly tokens: EntryTokenService,
  ) {}

  @Get('vapid-key')
  @Throttle(PUBLIC_LIMITS.vapidKey)
  vapid() {
    const publicKey = this.config.get<string>('push.publicKey');
    if (!publicKey || !this.config.get<string>('push.privateKey')) {
      throw new CodedException(404, ErrorCodes.PUSH_DISABLED, 'Push notifications are not configured');
    }
    return { publicKey };
  }

  @Get('locales')
  locales() {
    return {
      supportedLocales: this.config.get<string[]>('i18n.supportedLocales'),
      defaultLocale: this.config.get<string>('i18n.defaultLocale'),
    };
  }

  // ---- queues ----
  private async queueBySlug(slug: string) {
    if (!isValidSlug(slug)) throw notFound();
    const q = await this.resolver.queueBySlug(slug);
    if (!q) throw notFound();
    return q;
  }

  @Get('queues/:slug')
  @Throttle(PUBLIC_LIMITS.queueSummary)
  async queue(@Param('slug') slug: string) {
    const q = await this.queueBySlug(slug);
    return {
      ...(await this.read.publicSummary(q.tenantId, q)),
      supportedLocales: this.config.get<string[]>('i18n.supportedLocales'),
    };
  }

  @Post('queues/:slug/entries')
  @Throttle(PUBLIC_LIMITS.join)
  async join(@Param('slug') slug: string, @Body() dto: JoinDto) {
    const q = await this.queueBySlug(slug);
    const r = await this.ops.join(q.tenantId, q.id, dto, 'self');
    return {
      entryToken: r.token,
      entryUrl: this.tokens.url(r.token),
      displayCode: r.entry.displayCode,
      status: r.entry.status,
      position: r.position,
      etaMinutes: r.etaMinutes,
    };
  }

  // ---- entries (token is the only credential) ----
  @Get('entries/:token')
  @Throttle(PUBLIC_LIMITS.entry)
  view(@Param('token') token: string) {
    return this.entries.view(token);
  }

  @Post('entries/:token/cancel')
  @HttpCode(200)
  @Throttle(PUBLIC_LIMITS.entryDestructive)
  cancel(@Param('token') token: string) {
    return this.entries.cancel(token);
  }

  @Delete('entries/:token')
  @Throttle(PUBLIC_LIMITS.entryDestructive)
  remove(@Param('token') token: string) {
    return this.entries.remove(token);
  }

  @Patch('entries/:token')
  @Throttle(PUBLIC_LIMITS.entry)
  setLocale(@Param('token') token: string, @Body() dto: LocaleDto) {
    return this.entries.setLocale(token, dto.locale);
  }

  @Put('entries/:token/push-subscription')
  @Throttle(PUBLIC_LIMITS.entry)
  subscribe(@Param('token') token: string, @Body() dto: PushSubscriptionDto, @Headers('user-agent') ua?: string) {
    return this.entries.subscribe(token, dto, ua);
  }

  @Delete('entries/:token/push-subscription')
  @Throttle(PUBLIC_LIMITS.entry)
  unsubscribe(@Param('token') token: string) {
    return this.entries.unsubscribe(token);
  }

  @Get('entries/:token/manifest.webmanifest')
  @Throttle(PUBLIC_LIMITS.entry)
  async manifest(@Param('token') token: string, @Res({ passthrough: true }) res: Response) {
    const manifest = await this.entries.manifest(token);
    res.setHeader('Content-Type', 'application/manifest+json');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(Buffer.from(JSON.stringify(manifest)));
  }
}
