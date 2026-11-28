import { Global, Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { OdmModule } from '../database/odm.module';
import { Job } from './job.entity';
import { JOB_QUEUE } from './job-queue';
import { MongoJobQueue } from './mongo-job-queue';
import { JobRunnerService } from './job-runner.service';
import { JobResolver } from './job.resolver';
import { MaintenanceCleanupHandler } from './handlers/maintenance-cleanup.handler';

@Global()
@Module({
  imports: [ScheduleModule.forRoot(), OdmModule.forFeature([Job])],
  providers: [
    MongoJobQueue,
    { provide: JOB_QUEUE, useExisting: MongoJobQueue },
    JobRunnerService,
    JobResolver,
    MaintenanceCleanupHandler,
  ],
  exports: [JOB_QUEUE, MongoJobQueue, JobRunnerService, JobResolver],
})
export class JobsModule {}
