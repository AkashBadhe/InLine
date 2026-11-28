import { Module } from '@nestjs/common';
import { QueueController } from './queue.controller';
import { QueueConfigService } from './queue-config.service';
import { ServiceCatalogService } from './service-catalog.service';
import { ResourceService } from './resource.service';
import { QrService } from './qr.service';
import { StrategyRegistry } from '../engine';
import { QueueLockRepository } from '../entries/queue-lock.repository';
import { RealtimeBusModule } from '../realtime/realtime-bus.module';

@Module({
  imports: [RealtimeBusModule],
  controllers: [QueueController],
  providers: [
    QueueConfigService,
    ServiceCatalogService,
    ResourceService,
    QrService,
    QueueLockRepository,
    { provide: StrategyRegistry, useFactory: () => new StrategyRegistry() },
  ],
  exports: [QueueConfigService, QrService, StrategyRegistry, QueueLockRepository],
})
export class QueueModule {}
