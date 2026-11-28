import { Injectable, OnModuleInit } from '@nestjs/common';
import { In } from '../database/odm';
import { QueueEntry } from './queue-entry.entity';
import { QueueOperationsService } from './queue-operations.service';
import { QueueReadService } from './queue-read.service';
import { NotificationService } from '../notifications/notification.service';
import { QueueEventsBus } from '../realtime/queue-events.bus';
import { JobHandler } from '../jobs/job-handler';
import { JobRunnerService } from '../jobs/job-runner.service';
import { Job } from '../jobs/job.entity';
import { JOB_TYPES } from '../jobs/job-queue';
import { isApproaching } from '../engine';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';

interface Eta {
  position: number;
  etaMinutes: number | null;
}

/**
 * Job `queue.evaluate`: raises `approaching` notifications and, when any waiting entry's
 * position or ETA changed since the last evaluation, publishes QueueChanged. This service
 * is the single owner of change detection; the broadcaster has none.
 */
@Injectable()
export class QueueEvaluationService implements JobHandler, OnModuleInit {
  readonly type = JOB_TYPES.QUEUE_EVALUATE;
  private readonly lastEta = new Map<string, Map<string, Eta>>();

  constructor(
    private readonly runner: JobRunnerService,
    private readonly read: QueueReadService,
    private readonly notifications: NotificationService,
    private readonly bus: QueueEventsBus,
    @InjectTenantRepo(QueueEntry) private readonly entries: TenantScopedRepository<QueueEntry>,
  ) {}

  onModuleInit() {
    this.runner.register(this);
  }

  handle(job: Job): Promise<void> {
    return this.evaluate(job.tenantId, job.payload.queueId);
  }

  /** Number of tracked queues (the map must only hold queues that currently have waiting entries). */
  trackedQueues(): number {
    return this.lastEta.size;
  }

  async evaluate(tenantId: string, queueId: string): Promise<void> {
    let view;
    try {
      view = await this.read.buildQueueView(tenantId, queueId);
    } catch {
      this.lastEta.delete(queueId); // queue deleted
      return;
    }
    const waiting = view.snapshot.waiting;
    if (waiting.length === 0) {
      this.lastEta.delete(queueId);
      return;
    }

    const prev = this.lastEta.get(queueId);
    const next = new Map<string, Eta>();
    let changed = !prev || prev.size !== waiting.length;
    for (const w of waiting) {
      next.set(w.id, { position: w.position, etaMinutes: w.etaMinutes });
      const p = prev?.get(w.id);
      if (!p || p.position !== w.position || p.etaMinutes !== w.etaMinutes) changed = true;
    }
    this.lastEta.set(queueId, next); // replaced wholesale: entries that left are dropped

    const q = view.queue;
    if (q.approachingThresholdPositions != null || q.approachingThresholdMinutes != null) {
      const rows = await this.entries.find(tenantId, { where: { id: In(waiting.map((w) => w.id)) } });
      for (const entry of rows) {
        if (entry.withinThresholdAtJoin || entry.status !== 'waiting') continue;
        const w = next.get(entry.id);
        if (
          isApproaching(w.position, w.etaMinutes, {
            positions: q.approachingThresholdPositions,
            minutes: q.approachingThresholdMinutes,
          })
        ) {
          await this.notifications.enqueue(undefined, entry, 'approaching', 0);
        }
      }
    }
    if (changed) this.bus.publish({ tenantId, queueId, entryIds: [] });
  }
}

/** Job `queue.noshow` (design 8.2). */
@Injectable()
export class QueueNoShowHandler implements JobHandler, OnModuleInit {
  readonly type = JOB_TYPES.QUEUE_NOSHOW;

  constructor(
    private readonly runner: JobRunnerService,
    private readonly ops: QueueOperationsService,
  ) {}

  onModuleInit() {
    this.runner.register(this);
  }

  async handle(job: Job): Promise<void> {
    await this.ops.expireNoShow(job.tenantId, job.payload.entryId, job.payload.callCount);
  }
}
