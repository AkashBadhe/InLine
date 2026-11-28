import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { BranchService } from './branch.service';
import { CreateBranchDto, UpdateBranchDto } from './branch.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { TenantId } from '../common/decorators/tenant-id.decorator';

@ApiTags('branches')
@ApiBearerAuth()
@Controller('branches')
export class BranchController {
  constructor(private readonly branches: BranchService) {}

  @Get()
  list(@TenantId() tenantId: string) {
    return this.branches.list(tenantId);
  }

  @Get(':id')
  get(@TenantId() tenantId: string, @Param('id') id: string) {
    return this.branches.get(tenantId, id);
  }

  @Post()
  @Roles('owner', 'manager')
  create(@TenantId() tenantId: string, @Body() dto: CreateBranchDto) {
    return this.branches.create(tenantId, dto);
  }

  @Patch(':id')
  @Roles('owner', 'manager')
  update(@TenantId() tenantId: string, @Param('id') id: string, @Body() dto: UpdateBranchDto) {
    return this.branches.update(tenantId, id, dto);
  }

  @Delete(':id')
  @Roles('owner', 'manager')
  remove(@TenantId() tenantId: string, @Param('id') id: string) {
    return this.branches.remove(tenantId, id);
  }
}
