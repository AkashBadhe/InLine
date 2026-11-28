import { Inject, Injectable, Logger } from '@nestjs/common';
import { EntityManager, In } from '../database/odm';
import { NOTIFICATION_CHANNELS, NotifiableEntry, NotificationChannel } from './notification-channel';
import { Notification, NotificationType } from './notification.entity';
import { NotificationRepository } from './notification.repository';
import { NotificationSetting } from '../tenant/notification-setting.entity';
import { QueueEntry } from '../entries/queue-entry.entity';
import { Queue } from '../queue/queue.entity';
import { JOB_QUEUE, JOB_TYPES, JobQueue } from '../jobs/job-queue';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';
import { isApproaching } from '../engine';

export const toNotifiable = (e: QueueEntry): NotifiableEntry => ({
  id: e.id,
  tenantId: e.tenantId,
  name: e.name,
  phone: e.phone,
  email: e.email,
  locale: e.locale,
  displayCode: e.displayCode,
});

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);
  private readonly byKey: Map<string, NotificationChannel>;

  constructor(
    @Inject(NOTIFICATION_CHANNELS) channels: NotificationChannel[],
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
    private readonly repo: NotificationRepository,
    @InjectTenantRepo(NotificationSetting) private readonly settings: TenantScopedRepository<NotificationSetting>,
    @InjectTenantRepo(Notification) private readonly notifications: TenantScopedRepository<Notification>,
    @InjectTenantRepo(QueueEntry) private readonly entries: TenantScopedRepository<QueueEntry>,
    @InjectTenantRepo(Queue) private readonly queues: TenantScopedRepository<Queue>,
  ) {
    this.byKey = new Map(channels.map((c) => [c.key, c]));
  }

  channelKeys(): string[] {
    return [...this.byKey.keys()];
  }

  channel(key: string): NotificationChannel | undefined {
    return this.byKey.get(key);
  }

  /**
   * Creates one `pending` notification per effective, ready channel and a delivery job for each
   * newly created row. Idempotent through the unique key (entry, type, channel, sequence).
   * `manager` joins the caller's transaction (outbox pattern).
   */
  async enqueue(manager: EntityManager | undefined, entry: QueueEntry, type: NotificationType, sequence: number): Promise<number> {
    const settingsRepo = manager ? this.settings.withManager(manager) : this.settings;
    const setting = await settingsRepo.findOne(entry.tenantId);
    if (setting && !setting.enabledTypes.includes(type)) return 0;
    const enabledForTenant = setting ? setting.enabledChannels : [...this.byKey.keys()];

    let created = 0;
    for (const key of enabledForTenant) {
      const channel = this.byKey.get(key);
      if (!channel || !channel.isEnabled()) continue;
      if (!(await channel.isReady(toNotifiable(entry)))) continue;
      const id = await this.repo.insertIfAbsent(entry.tenantId, entry.id, type, key, sequence, manager);
      if (!id) continue; // already handled
      await this.jobs.enqueue(
        {
          tenantId: entry.tenantId,
          type: JOB_TYPES.NOTIFICATION_DELIVER,
          payload: { notificationId: id, entryId: entry.id },
          dedupeKey: `notify:${id}`,
        },
        manager,
      );
      created++;
    }
    return created;
  }

  /**
   * After a push subscription is registered: enqueue what the entry is owed now
   * (joined, approaching if it meets the threshold, ready for the current call). Idempotent.
   */
  async reconcile(tenantId: string, entryId: string, position?: number | null, etaMinutes?: number | null): Promise<void> {
    const entry = await this.entries.findById(tenantId, entryId);
    if (!entry) return;
    if (entry.status === 'waiting' || entry.status === 'called') {
      await this.enqueue(undefined, entry, 'joined', 0);
    }
    if (entry.status === 'waiting' && position != null && !entry.withinThresholdAtJoin) {
      const q = await this.queues.findById(tenantId, entry.queueId);
      if (q && isApproaching(position, etaMinutes ?? null, { positions: q.approachingThresholdPositions, minutes: q.approachingThresholdMinutes })) {
        await this.enqueue(undefined, entry, 'approaching', 0);
      }
    }
    if (entry.status === 'called' && entry.callCount > 0) {
      await this.enqueue(undefined, entry, 'ready', entry.callCount);
    }
  }

  /** Delivery status rows for the dashboard. */
  async listForEntry(tenantId: string, entryId: string) {
    await this.entries.getById(tenantId, entryId); // 404 for unknown / other tenants
    const rows = await this.notifications.find(tenantId, { where: { entryId }, order: { createdAt: 'ASC' } });
    return rows.map((n) => ({
      id: n.id,
      type: n.type,
      channel: n.channel,
      status: n.status,
      attempts: n.attempts,
      lastError: n.lastError,
      sentAt: n.sentAt,
    }));
  }

  async deleteForEntry(manager: EntityManager, tenantId: string, entryId: string): Promise<void> {
    await this.notifications.withManager(manager).removeMany(tenantId, { entryId });
  }

  /** Marks pending `ready` notifications of an entry as skipped (no-show expiry). */
  async skipPendingReady(manager: EntityManager, tenantId: string, entryId: string): Promise<void> {
    await this.notifications
      .withManager(manager)
      .updateMany(tenantId, { entryId, type: In(['ready']) as any, status: 'pending' }, { status: 'skipped', lastError: 'stale' });
  }

  warn(msg: string) {
    this.logger.warn(msg);
  }
}
