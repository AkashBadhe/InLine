import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { DataSource } from '../database/odm';
import { randomUUID } from 'crypto';
import { JOB_QUEUE, JOB_TYPES, retryDelayMs } from './job-queue';
import { MongoJobQueue } from './mongo-job-queue';
import { Job } from './job.entity';
import { JobHandler } from './job-handler';
import { overdueCalledEntries, queuesNeedingTimedEvaluation } from './maintenance.queries';
import { Clock } from '../common/clock/clock';

/**
 * Polls the job table. All timers are rows, so a restart loses nothing.
 * Handlers register themselves (`register`) from their own modules.
 */
@Injectable()
export class JobRunnerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(JobRunnerService.name);
  private readonly handlers = new Map<string, JobHandler>();
  private readonly workerId = `w-${randomUUID().slice(0, 8)}`;
  private running = false;
  private sweeping = false;
  private lastReap = 0;

  constructor(
    @Inject(JOB_QUEUE) private readonly queue: MongoJobQueue,
    private readonly ds: DataSource,
    private readonly config: ConfigService,
    private readonly scheduler: SchedulerRegistry,
    private readonly clock: Clock,
  ) {}

  register(handler: JobHandler): void {
    this.handlers.set(handler.type, handler);
  }

  hasHandler(type: string): boolean {
    return this.handlers.has(type);
  }

  onModuleInit(): void {
    if (!this.config.get<boolean>('jobs.enabled')) {
      this.logger.log('Background jobs disabled (JOBS_ENABLED=false)');
      return;
    }
    const poll = setInterval(() => void this.tick(), this.config.get<number>('jobs.pollMs'));
    const sweep = setInterval(() => void this.sweep(), this.config.get<number>('jobs.sweepMs'));
    this.scheduler.addInterval('inline-job-poll', poll);
    this.scheduler.addInterval('inline-job-sweep', sweep);
  }

  onModuleDestroy(): void {
    for (const name of ['inline-job-poll', 'inline-job-sweep']) {
      try {
        clearInterval(this.scheduler.getInterval(name));
        this.scheduler.deleteInterval(name);
      } catch {
        // not registered
      }
    }
  }

  /** One poll: reaper (every 60 s), claim, run handlers concurrently. Returns the number of jobs processed. */
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      if (Date.now() - this.lastReap > 60_000) {
        this.lastReap = Date.now();
        await this.queue.reap().catch((e) => this.logger.warn(`Reaper failed: ${e.message}`));
      }
      const jobs = await this.queue.claim(this.config.get<number>('jobs.batchSize'), this.workerId);
      await Promise.allSettled(jobs.map((j) => this.run(j)));
      return jobs.length;
    } catch (err: any) {
      this.logger.warn(`Job poll failed: ${err?.message}`);
      return 0;
    } finally {
      this.running = false;
    }
  }

  async run(job: Job): Promise<void> {
    const handler = this.handlers.get(job.type);
    if (!handler) {
      this.logger.error(`No handler for job type ${job.type}`);
      await this.queue.fail(job.id, `No handler for ${job.type}`, null);
      return;
    }
    try {
      await handler.handle(job);
      await this.queue.complete(job.id);
    } catch (err: any) {
      const message = err?.message ?? 'error';
      if (job.attempts < job.maxAttempts) {
        this.logger.warn(`Job ${job.type} failed (attempt ${job.attempts}/${job.maxAttempts}): ${message}`);
        await this.queue.fail(job.id, message, new Date(Date.now() + retryDelayMs(job.attempts)));
      } else {
        this.logger.error(`Job ${job.type} is dead after ${job.attempts} attempts: ${message}`);
        await this.queue.fail(job.id, message, null);
      }
    }
  }

  /**
   * Sweeper (cross-tenant, maintenance.queries.ts only): timed evaluations, no-show recovery, daily cleanup.
   */
  async sweep(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      for (const q of await queuesNeedingTimedEvaluation(this.ds)) {
        await this.queue.enqueue({
          tenantId: q.tenantId,
          type: JOB_TYPES.QUEUE_EVALUATE,
          payload: { queueId: q.queueId },
          dedupeKey: `evaluate:${q.queueId}`,
        });
      }
      // noshow.recover: a called entry can never stay called forever, even if its job row was lost
      for (const e of await overdueCalledEntries(this.ds)) {
        await this.queue.enqueue({
          tenantId: e.tenantId,
          type: JOB_TYPES.QUEUE_NOSHOW,
          payload: { entryId: e.id, callCount: e.callCount, queueId: e.queueId },
          dedupeKey: `noshow:${e.id}:${e.callCount}`,
        });
      }
      // daily cleanup, once per UTC day (wider unique index covers pending, running and done)
      const day = this.clock.now().toISOString().slice(0, 10);
      await this.queue.enqueue({
        tenantId: null,
        type: JOB_TYPES.MAINTENANCE_CLEANUP,
        payload: {},
        dedupeKey: `cleanup:${day}`,
      });
    } catch (err: any) {
      this.logger.warn(`Sweep failed: ${err?.message}`);
    } finally {
      this.sweeping = false;
    }
  }
}
