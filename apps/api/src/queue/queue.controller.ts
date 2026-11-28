import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { QueueConfigService } from './queue-config.service';
import { ServiceCatalogService } from './service-catalog.service';
import { ResourceService } from './resource.service';
import { QrService } from './qr.service';
import {
  CreateQueueDto,
  CreateResourceDto,
  CreateServiceDto,
  ResourceAvailabilityDto,
  UpdateQueueDto,
  UpdateResourceDto,
  UpdateServiceDto,
} from './queue.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { TenantId } from '../common/decorators/tenant-id.decorator';
import { badRequest, ErrorCodes } from '../common/error-codes';

@ApiTags('queues')
@ApiBearerAuth()
@Controller()
export class QueueController {
  constructor(
    private readonly queues: QueueConfigService,
    private readonly catalog: ServiceCatalogService,
    private readonly resources: ResourceService,
    private readonly qr: QrService,
  ) {}

  // ---- queues ----
  @Get('queues')
  list(@TenantId() t: string, @Query('branchId') branchId?: string) {
    return this.queues.list(t, branchId);
  }

  @Post('queues')
  @Roles('owner', 'manager')
  create(@TenantId() t: string, @Body() dto: CreateQueueDto) {
    return this.queues.create(t, dto);
  }

  @Get('queues/:id')
  get(@TenantId() t: string, @Param('id') id: string) {
    return this.queues.get(t, id);
  }

  @Patch('queues/:id')
  @Roles('owner', 'manager')
  update(@TenantId() t: string, @Param('id') id: string, @Body() dto: UpdateQueueDto) {
    return this.queues.update(t, id, dto);
  }

  @Delete('queues/:id')
  @Roles('owner', 'manager')
  remove(@TenantId() t: string, @Param('id') id: string) {
    return this.queues.remove(t, id);
  }

  @Get('queues/:id/link')
  async link(@TenantId() t: string, @Param('id') id: string) {
    const q = await this.queues.get(t, id);
    return { url: this.qr.joinUrl(q.slug) };
  }

  @Get('queues/:id/qr')
  async qrCode(
    @TenantId() t: string,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
    @Query('format') format = 'png',
    @Query('size') sizeRaw = '512',
    @Query('download') download?: string,
  ) {
    if (format !== 'png' && format !== 'svg') throw badRequest(ErrorCodes.VALIDATION, 'format must be png or svg');
    const size = parseInt(sizeRaw, 10);
    if (!Number.isInteger(size) || size < 128 || size > 1024) {
      throw badRequest(ErrorCodes.VALIDATION, 'size must be between 128 and 1024');
    }
    const q = await this.queues.get(t, id);
    const body = await this.qr.render(q.slug, format, size);
    res.setHeader('Content-Type', format === 'svg' ? 'image/svg+xml' : 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    if (download) res.setHeader('Content-Disposition', `attachment; filename="queue-${q.slug}.${format}"`);
    return new StreamableFile(Buffer.isBuffer(body) ? body : Buffer.from(body));
  }

  // ---- services ----
  @Get('queues/:queueId/services')
  listServices(@TenantId() t: string, @Param('queueId') queueId: string) {
    return this.catalog.list(t, queueId);
  }

  @Post('queues/:queueId/services')
  @Roles('owner', 'manager')
  createService(@TenantId() t: string, @Param('queueId') queueId: string, @Body() dto: CreateServiceDto) {
    return this.catalog.create(t, queueId, dto);
  }

  @Patch('services/:id')
  @Roles('owner', 'manager')
  updateService(@TenantId() t: string, @Param('id') id: string, @Body() dto: UpdateServiceDto) {
    return this.catalog.update(t, id, dto);
  }

  @Delete('services/:id')
  @Roles('owner', 'manager')
  removeService(@TenantId() t: string, @Param('id') id: string) {
    return this.catalog.remove(t, id);
  }

  // ---- resources ----
  @Get('queues/:queueId/resources')
  listResources(@TenantId() t: string, @Param('queueId') queueId: string) {
    return this.resources.list(t, queueId);
  }

  @Post('queues/:queueId/resources')
  @Roles('owner', 'manager')
  createResource(@TenantId() t: string, @Param('queueId') queueId: string, @Body() dto: CreateResourceDto) {
    return this.resources.create(t, queueId, dto);
  }

  @Patch('resources/:id')
  @Roles('owner', 'manager')
  updateResource(@TenantId() t: string, @Param('id') id: string, @Body() dto: UpdateResourceDto) {
    return this.resources.update(t, id, dto);
  }

  @Patch('resources/:id/availability')
  setAvailability(@TenantId() t: string, @Param('id') id: string, @Body() dto: ResourceAvailabilityDto) {
    return this.resources.setAvailability(t, id, dto.isActive);
  }

  @Delete('resources/:id')
  @Roles('owner', 'manager')
  removeResource(@TenantId() t: string, @Param('id') id: string) {
    return this.resources.remove(t, id);
  }
}
