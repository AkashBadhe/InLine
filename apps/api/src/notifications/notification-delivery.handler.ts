import { Injectable, OnModuleInit } from '@nestjs/common';
import { ChannelResult } from './notification-channel';
import { Notification } from './notification.entity';
import { NotificationService } from './notification.service';
import { toNotifiable } from './notification.service';
import { QueueEntry } from '../entries/queue-entry.entity';
import { Queue } from '../queue/queue.entity';
import { Resource } from '../queue/resource.entity';
import { I18nService } from '../i18n/i18n.service';
import { JobHandler, RetryableJobError } from '../jobs/job-handler';
import { JobRunnerService } from '../jobs/job-runner.service';
import { Job } from '../jobs/job.entity';
import { JOB_TYPES } from '../jobs/job-queue';
import { Clock } from '../common/clock/clock';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';

/** Job `notification.deliver` (design 9.4). */
@Injectable()
export class NotificationDeliveryHandler implements JobHandler, OnModuleInit {
  readonly type = JOB_TYPES.NOTIFICATION_DELIVER;

  constructor(
    private readonly runner: JobRunnerService,
    private readonly notifications: NotificationService,
    private readonly i18n: I18nService,
    private readonly clock: Clock,
    @InjectTenantRepo(Notification) private readonly rows: TenantScopedRepository<Notification>,
    @InjectTenantRepo(QueueEntry) private readonly entries: TenantScopedRepository<QueueEntry>,
    @InjectTenantRepo(Queue) private readonly queues: TenantScopedRepository<Queue>,
    @InjectTenantRepo(Resource) private readonly resources: TenantScopedRepository<Resource>,
  ) {}

  onModuleInit() {
    this.runner.register(this);
  }

  private async finish(n: Notification, status: Notification['status'], reason: string | null, sent = false) {
    n.status = status;
    n.lastError = reason;
    if (sent) n.sentAt = this.clock.now();
    await this.rows.save(n.tenantId, n);
  }

  async handle(job: Job): Promise<void> {
    const tenantId = job.tenantId;
    const n = await this.rows.findById(tenantId, job.payload.notificationId);
    if (!n || n.status !== 'pending') return;

    const entry = await this.entries.findById(tenantId, n.entryId);
    if (!entry || entry.anonymisedAt) return this.finish(n, 'skipped', 'entry_gone');

    const stale =
      (n.type === 'ready' && !(entry.status === 'called' && entry.callCount === n.sequence)) ||
      (n.type === 'approaching' && entry.status !== 'waiting') ||
      (n.type === 'joined' && !(entry.status === 'waiting' || entry.status === 'called'));
    if (stale) return this.finish(n, 'skipped', 'stale');

    const channel = this.notifications.channel(n.channel);
    if (!channel || !channel.isEnabled()) return this.finish(n, 'failed', 'channel_unavailable');

    const queue = await this.queues.findById(tenantId, entry.queueId);
    const resource = entry.resourceId ? await this.resources.findById(tenantId, entry.resourceId) : null;
    const params = {
      code: entry.displayCode,
      queue: queue?.name ?? '',
      place: resource?.name ?? queue?.name ?? '',
    };
    const message = {
      type: n.type,
      title: this.i18n.t(entry.locale, `notify.${n.type}.title`, params),
      body: this.i18n.t(entry.locale, `notify.${n.type}.body`, params),
      url: '',
      locale: entry.locale,
    };

    n.attempts += 1;
    const result = await channel.send(message, toNotifiable(entry));
    if (result.ok) return this.finish(n, 'sent', null, true);

    const failure = result as Extract<ChannelResult, { ok: false }>;
    const reason = (failure.reason ?? 'error').slice(0, 500);
    if (failure.retryable) {
      if (job.attempts < job.maxAttempts) {
        n.lastError = reason;
        await this.rows.save(n.tenantId, n);
        throw new RetryableJobError(reason);
      }
      await this.finish(n, 'failed', reason);
      throw new RetryableJobError(reason); // job becomes dead
    }
    // non-retryable: no_target means the customer has nothing to notify through
    return this.finish(n, reason === 'no_target' ? 'skipped' : 'failed', reason);
  }
}
