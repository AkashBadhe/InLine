import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as webpush from 'web-push';
import { ChannelResult, NotifiableEntry, NotificationChannel, RenderedNotification } from '../notification-channel';
import { PushSubscription } from '../push-subscription.entity';
import { EntryTokenCrypto } from '../entry-token-crypto';
import { InjectTenantRepo } from '../../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../../common/tenancy/tenant-scoped.repository';

@Injectable()
export class WebPushChannel implements NotificationChannel {
  readonly key = 'web-push';
  private readonly logger = new Logger('NotifyWebPush');
  private readonly enabled: boolean;
  private readonly crypto: EntryTokenCrypto;
  private readonly publicWebUrl: string;

  constructor(
    config: ConfigService,
    @InjectTenantRepo(PushSubscription) private readonly subs: TenantScopedRepository<PushSubscription>,
  ) {
    const pub = config.get<string>('push.publicKey');
    const priv = config.get<string>('push.privateKey');
    this.enabled = !!(pub && priv);
    this.publicWebUrl = (config.get<string>('publicWebUrl') ?? '').replace(/\/+$/, '');
    this.crypto = new EntryTokenCrypto(config.get<string>('security.entryTokenEncKey'));
    if (this.enabled) {
      webpush.setVapidDetails(config.get<string>('push.subject'), pub, priv);
    } else {
      this.logger.warn('VAPID keys are not set: web-push channel is disabled (run pnpm vapid:generate)');
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  async isReady(entry: NotifiableEntry): Promise<boolean> {
    return (await this.subs.count(entry.tenantId, { entryId: entry.id })) > 0;
  }

  async send(message: RenderedNotification, target: NotifiableEntry): Promise<ChannelResult> {
    const rows = await this.subs.find(target.tenantId, { where: { entryId: target.id } });
    if (!rows.length) return { ok: false, retryable: false, reason: 'no_target' };

    const gone: string[] = [];
    let anySuccess = false;
    let anyRetryable = false;
    let lastReason = '';

    for (const sub of rows) {
      const token = this.crypto.decrypt(sub.tokenEnc);
      if (!token) {
        gone.push(sub.endpoint);
        continue;
      }
      const payload = JSON.stringify({
        notification: {
          title: message.title,
          body: message.body,
          icon: '/assets/icons/icon-192.png',
          badge: '/assets/icons/badge-72.png',
          vibrate: [200, 100, 200],
          tag: `inline-${target.id}`,
          renotify: true,
          requireInteraction: message.type === 'ready',
          data: {
            onActionClick: {
              default: { operation: 'navigateLastFocusedOrOpen', url: `${this.publicWebUrl}/t/${token}` },
            },
          },
        },
      });
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
          { TTL: message.type === 'joined' ? 600 : 3600, urgency: message.type === 'joined' ? 'normal' : 'high' },
        );
        anySuccess = true;
      } catch (err: any) {
        const status = err?.statusCode;
        if (status === 404 || status === 410) {
          gone.push(sub.endpoint);
        } else if (status === 429 || !status || (status >= 500 && status < 600)) {
          anyRetryable = true;
          lastReason = `push ${status ?? 'network'}`;
        } else {
          lastReason = `push ${status}`;
          this.logger.error(`Non-retryable push error ${status} (likely VAPID/payload)`);
        }
      }
    }

    for (const endpoint of gone) {
      await this.subs.removeMany(target.tenantId, { entryId: target.id, endpoint } as any);
    }
    if (anySuccess) return { ok: true };
    if (anyRetryable) return { ok: false, retryable: true, reason: lastReason, goneTargets: gone };
    return {
      ok: false,
      retryable: false,
      reason: lastReason || (gone.length ? 'subscription_gone' : 'no_target'),
      goneTargets: gone,
    };
  }
}
