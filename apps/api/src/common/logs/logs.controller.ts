import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/decorators/roles.decorator';
import { TenantId } from '../decorators/tenant-id.decorator';
import { ErrorLogRepository } from './error-log.repository';

@ApiTags('logs')
@ApiBearerAuth()
@Controller('logs')
export class LogsController {
  constructor(private readonly logs: ErrorLogRepository) {}

  @Get()
  @Roles('owner')
  async list(@TenantId() tenantId: string, @Query('limit') limit?: string) {
    const n = Math.min(Math.max(parseInt(limit ?? '50', 10) || 50, 1), 200);
    return this.logs.listForTenant(tenantId, n);
  }
}
