import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PublicResolver } from './public.resolver';
import { PushSubscriptionDto } from './public.dto';
import { QueueEntry } from '../entries/queue-entry.entity';
import { QueueOperationsService } from '../entries/queue-operations.service';
import { QueueReadService } from '../entries/queue-read.service';
import { PushSubscription } from '../notifications/push-subscription.entity';
import { NotificationService } from '../notifications/notification.service';
import { EntryTokenCrypto } from '../notifications/entry-token-crypto';
import { isAllowedPushEndpoint } from '../notifications/push-endpoint';
import { TenantRepository } from '../tenant/tenant.repository';
import { badRequest, conflict, ErrorCodes, notFound } from '../common/error-codes';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';
import { isValidEntryToken, sha256Hex } from '../common/util/token';

@Injectable()
export class PublicEntryService {
  private readonly crypto: EntryTokenCrypto;

  constructor(
    private readonly config: ConfigService,
    private readonly resolver: PublicResolver,
    private readonly ops: QueueOperationsService,
    private readonly read: QueueReadService,
    private readonly notifications: NotificationService,
    private readonly tenants: TenantRepository,
    @InjectTenantRepo(PushSubscription) private readonly subs: TenantScopedRepository<PushSubscription>,
  ) {
    this.crypto = new EntryTokenCrypto(config.get<string>('security.entryTokenEncKey'));
  }

  /** Token -> entry (404 for malformed, unknown or anonymised tokens). */
  async resolve(token: string): Promise<QueueEntry> {
    if (!isValidEntryToken(token)) throw notFound();
    const entry = await this.resolver.entryByTokenHash(sha256Hex(token));
    if (!entry || entry.anonymisedAt) throw notFound();
    return entry;
  }

  async view(token: string) {
    const entry = await this.resolve(token);
    const { view, queueView } = await this.read.entryView(entry.tenantId, entry);
    const tenant = await this.tenants.getById(entry.tenantId);
    const service = entry.serviceId ? queueView.services.find((s) => s.id === entry.serviceId) : null;
    const hasPush = (await this.subs.count(entry.tenantId, { entryId: entry.id })) > 0;
    return {
      displayCode: entry.displayCode,
      status: view.status,
      name: entry.name,
      queueName: queueView.queue.name,
      businessName: tenant?.name ?? '',
      serviceName: service?.name ?? null,
      resourceName: view.resourceName,
      position: view.position,
      waitingAhead: view.waitingAhead,
      etaMinutes: view.etaMinutes,
      estimatedStartAt: view.estimatedStartAt,
      nowServing: view.nowServing,
      calledAt: view.calledAt,
      graceDeadlineAt: view.graceDeadlineAt,
      locale: entry.locale,
      hasPushSubscription: hasPush,
      canCancel: entry.status === 'waiting' || entry.status === 'called',
      queueState: view.queueState,
    };
  }

  async cancel(token: string) {
    const entry = await this.resolve(token);
    await this.ops.act(entry.tenantId, entry.id, 'cancel', { actor: 'customer' });
    return { cancelled: true };
  }

  async remove(token: string) {
    const entry = await this.resolve(token);
    return this.ops.anonymise(entry.tenantId, entry.id, 'customer');
  }

  async setLocale(token: string, locale: string) {
    const entry = await this.resolve(token);
    await this.ops.setLocale(entry.tenantId, entry.id, locale);
    return { locale };
  }

  async subscribe(token: string, dto: PushSubscriptionDto, userAgent?: string) {
    const entry = await this.resolve(token);
    if (!isAllowedPushEndpoint(dto.endpoint, this.config.get<string[]>('push.endpointAllowlist'))) {
      throw badRequest(ErrorCodes.PUSH_ENDPOINT_INVALID, 'Push endpoint is not allowed');
    }
    if (!['waiting', 'called', 'serving'].includes(entry.status)) {
      throw conflict(ErrorCodes.ILLEGAL_TRANSITION, 'This entry is finished', { from: entry.status, action: 'subscribe' });
    }
    const tenantId = entry.tenantId;
    const existing = await this.subs.find(tenantId, { where: { entryId: entry.id }, order: { createdAt: 'ASC' } });
    const same = existing.find((s) => s.endpoint === dto.endpoint);
    if (same) {
      same.p256dh = dto.keys.p256dh;
      same.auth = dto.keys.auth;
      same.tokenEnc = this.crypto.encrypt(token);
      await this.subs.save(tenantId, same);
    } else {
      // at most 3 per entry: the oldest is replaced
      while (existing.length >= 3) {
        const oldest = existing.shift();
        await this.subs.remove(tenantId, oldest.id);
      }
      await this.subs.save(
        tenantId,
        this.subs.create(tenantId, {
          entryId: entry.id,
          endpoint: dto.endpoint,
          p256dh: dto.keys.p256dh,
          auth: dto.keys.auth,
          tokenEnc: this.crypto.encrypt(token),
          userAgent: userAgent?.slice(0, 255) ?? null,
        }),
      );
    }
    const { view } = await this.read.entryView(tenantId, entry);
    await this.notifications.reconcile(tenantId, entry.id, view.position, view.etaMinutes);
    return { subscribed: true };
  }

  async unsubscribe(token: string) {
    const entry = await this.resolve(token);
    await this.subs.removeMany(entry.tenantId, { entryId: entry.id });
    return { subscribed: false };
  }

  /**
   * Per-entry web app manifest, linked from the customer's status page so that "Add to Home Screen"
   * opens this entry's page (iOS only delivers Web Push to home-screen apps). The manifest is served
   * by the API, which can live on another origin than the web app, so every URL is absolute and
   * points at the web app: a start_url on another origin than the page would be ignored.
   */
  async manifest(token: string) {
    const entry = await this.resolve(token);
    const web = (this.config.get<string>('publicWebUrl') ?? '').replace(/\/+$/, '');
    const icons = [
      { src: `${web}/assets/icons/icon-192.png`, sizes: '192x192', type: 'image/png' },
      { src: `${web}/assets/icons/icon-512.png`, sizes: '512x512', type: 'image/png' },
      { src: `${web}/assets/icons/maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ];
    const start = `${web}/t/${token}`;
    return {
      id: start,
      name: `InLine ${entry.displayCode}`,
      short_name: 'InLine',
      start_url: start,
      scope: `${web}/`,
      display: 'standalone',
      theme_color: '#0f766e',
      background_color: '#f8fafc',
      icons,
    };
  }
}
