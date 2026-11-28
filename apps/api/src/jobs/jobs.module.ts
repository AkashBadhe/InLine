import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { Job } from './job.entity';
import { JOB_QUEUE } from './job-queue';
import { PostgresJobQueue } from './postgres-job-queue';
import { JobRunnerService } from './job-runner.service';
import { JobResolver } from './job.resolver';
import { MaintenanceCleanupHandler } from './handlers/maintenance-cleanup.handler';

@Global()
@Module({
  imports: [ScheduleModule.forRoot(), TypeOrmModule.forFeature([Job])],
  providers: [
    PostgresJobQueue,
    { provide: JOB_QUEUE, useExisting: PostgresJobQueue },
    JobRunnerService,
    JobResolver,
    MaintenanceCleanupHandler,
  ],
  exports: [JOB_QUEUE, PostgresJobQueue, JobRunnerService, JobResolver],
})
export class JobsModule {}
