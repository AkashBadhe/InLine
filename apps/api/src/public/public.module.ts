import { Module } from '@nestjs/common';
import { PublicController } from './public.controller';
import { PublicResolver } from './public.resolver';
import { PublicEntryService } from './public-entry.service';
import { EntriesModule } from '../entries/entries.module';
import { TenantModule } from '../tenant/tenant.module';

@Module({
  imports: [EntriesModule, TenantModule],
  controllers: [PublicController],
  providers: [PublicResolver, PublicEntryService],
  exports: [PublicResolver, PublicEntryService],
})
export class PublicModule {}
