import { Module } from '@nestjs/common';
import { EntriesController } from './entries.controller';
import { QueueOperationsService } from './queue-operations.service';
import { QueueReadService } from './queue-read.service';
import { QueueReadRepository } from './queue-read.repository';
import { EntriesQueryService } from './entries-query.service';
import { EntryTokenService } from './entry-token.service';
import { QueueEvaluationService, QueueNoShowHandler } from './queue-evaluation.service';
import { QueueModule } from '../queue/queue.module';
import { TenantModule } from '../tenant/tenant.module';

@Module({
  imports: [QueueModule, TenantModule],
  controllers: [EntriesController],
  providers: [
    QueueOperationsService,
    QueueReadService,
    QueueReadRepository,
    EntriesQueryService,
    EntryTokenService,
    QueueEvaluationService,
    QueueNoShowHandler,
  ],
  exports: [QueueOperationsService, QueueReadService, EntryTokenService, QueueEvaluationService],
})
export class EntriesModule {}
