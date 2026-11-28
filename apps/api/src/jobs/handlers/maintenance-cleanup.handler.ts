import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DataSource } from '../../database/odm';
import { JobHandler } from '../job-handler';
import { JobRunnerService } from '../job-runner.service';
import { Job } from '../job.entity';
import { JOB_TYPES } from '../job-queue';
import { purgeExpiredRefreshTokens, purgeOldDoneJobs } from '../maintenance.queries';

@Injectable()
export class MaintenanceCleanupHandler implements JobHandler, OnModuleInit {
  readonly type = JOB_TYPES.MAINTENANCE_CLEANUP;
  private readonly logger = new Logger(MaintenanceCleanupHandler.name);

  constructor(
    private readonly runner: JobRunnerService,
    private readonly ds: DataSource,
  ) {}

  onModuleInit() {
    this.runner.register(this);
  }

  async handle(_job: Job): Promise<void> {
    const jobs = await purgeOldDoneJobs(this.ds);
    const tokens = await purgeExpiredRefreshTokens(this.ds);
    this.logger.log(`Cleanup removed ${jobs} done jobs and ${tokens} expired refresh tokens`);
  }
}
