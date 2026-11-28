import { Body, Controller, Get, Patch, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { TenantService } from './tenant.service';
import { UpdateNotificationSettingsDto, UpdateTenantDto } from './dto/tenant.dto';
import { TenantId } from '../common/decorators/tenant-id.decorator';
import { Roles } from '../auth/decorators/roles.decorator';

@ApiTags('tenant')
@ApiBearerAuth()
@Controller('tenant')
export class TenantController {
  constructor(private readonly tenants: TenantService) {}

  @Get()
  get(@TenantId() tenantId: string) {
    return this.tenants.get(tenantId);
  }

  @Patch()
  @Roles('owner', 'manager')
  update(@TenantId() tenantId: string, @Body() dto: UpdateTenantDto) {
    return this.tenants.update(tenantId, dto);
  }

  @Get('notification-settings')
  @Roles('owner', 'manager')
  getSettings(@TenantId() tenantId: string) {
    return this.tenants.getNotificationSettings(tenantId);
  }

  @Put('notification-settings')
  @Roles('owner', 'manager')
  putSettings(@TenantId() tenantId: string, @Body() dto: UpdateNotificationSettingsDto) {
    return this.tenants.putNotificationSettings(tenantId, dto);
  }
}
