import { Module } from '@nestjs/common';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeBroadcaster } from './realtime.broadcaster';
import { AuthModule } from '../auth/auth.module';
import { EntriesModule } from '../entries/entries.module';
import { PublicModule } from '../public/public.module';

@Module({
  imports: [AuthModule, EntriesModule, PublicModule],
  providers: [RealtimeGateway, RealtimeBroadcaster],
})
export class RealtimeModule {}
