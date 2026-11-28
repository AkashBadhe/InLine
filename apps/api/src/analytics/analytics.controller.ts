import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { AnalyticsService } from './analytics.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { TenantId } from '../common/decorators/tenant-id.decorator';

export class AnalyticsQuery {
  @IsOptional() @IsString() @MaxLength(10) from?: string;
  @IsOptional() @IsString() @MaxLength(10) to?: string;
  @IsOptional() @IsUUID() queueId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(['queue', 'branch']) groupBy?: 'queue' | 'branch';
}

/**
 * Definitions (also shown in the UI help text):
 * - abandonment = cancelled before the first call (status cancelled and call_count = 0)
 * - no-show = any entry that ever hit no_show_at, even if staff restored it afterwards
 */
@ApiTags('analytics')
@ApiBearerAuth()
@Roles('owner', 'manager')
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('summary')
  summary(@TenantId() t: string, @Query() q: AnalyticsQuery) {
    return this.analytics.summary(t, q);
  }

  @Get('hourly')
  hourly(@TenantId() t: string, @Query() q: AnalyticsQuery) {
    return this.analytics.hourly(t, q);
  }

  @Get('daily')
  daily(@TenantId() t: string, @Query() q: AnalyticsQuery) {
    return this.analytics.daily(t, q);
  }
}
