import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { StaffService } from './staff.service';
import { CreateStaffDto, ResetPasswordDto, UpdateStaffDto } from './dto/staff.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { TenantId } from '../common/decorators/tenant-id.decorator';
import { AuthenticatedUser } from '../auth/auth-user';

@ApiTags('staff')
@ApiBearerAuth()
@Roles('owner', 'manager')
@Controller('staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  list(@TenantId() tenantId: string) {
    return this.staff.list(tenantId);
  }

  @Post()
  create(@CurrentUser() actor: AuthenticatedUser, @Body() dto: CreateStaffDto) {
    return this.staff.create(actor, dto);
  }

  @Patch(':id')
  update(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateStaffDto) {
    return this.staff.update(actor, id, dto);
  }

  @Post(':id/reset-password')
  @HttpCode(200)
  reset(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() dto: ResetPasswordDto) {
    return this.staff.resetPassword(actor, id, dto.password);
  }

  @Delete(':id')
  remove(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.staff.deactivate(actor, id);
  }
}
