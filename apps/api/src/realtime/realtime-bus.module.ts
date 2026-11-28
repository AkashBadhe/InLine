import { Global, Module } from '@nestjs/common';
import { QueueEventsBus } from './queue-events.bus';

/** The bus is a leaf dependency (entries -> bus <- realtime gateway). */
@Global()
@Module({ providers: [QueueEventsBus], exports: [QueueEventsBus] })
export class RealtimeBusModule {}
