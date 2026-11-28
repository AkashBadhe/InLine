import { Module } from '@nestjs/common';
import { OdmModule } from '../database/odm.module';
import { Tenant } from './tenant.entity';
import { TenantRepository } from './tenant.repository';
import { TenantService } from './tenant.service';
import { TenantController } from './tenant.controller';

@Module({
  imports: [OdmModule.forFeature([Tenant])],
  controllers: [TenantController],
  providers: [TenantRepository, TenantService],
  exports: [TenantRepository, TenantService],
})
export class TenantModule {}
