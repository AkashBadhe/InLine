import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { QueueOperationsService } from './queue-operations.service';
import { QueueReadService } from './queue-read.service';
import { EntriesQueryService } from './entries-query.service';
import { EntryTokenService } from './entry-token.service';
import { entryDto } from './entry-view';
import { AddEntryDto, CallNextDto, ListEntriesQuery, PatchEntryDto, RestoreDto, StartDto } from './entries.dto';
import { NotificationService } from '../notifications/notification.service';
import { TenantId } from '../common/decorators/tenant-id.decorator';

@ApiTags('entries')
@ApiBearerAuth()
@Controller()
export class EntriesController {
  constructor(
    private readonly ops: QueueOperationsService,
    private readonly read: QueueReadService,
    private readonly query: EntriesQueryService,
    private readonly tokens: EntryTokenService,
    private readonly notifications: NotificationService,
  ) {}

  @Get('queues/:id/live')
  async live(@TenantId() t: string, @Param('id') id: string) {
    return (await this.read.buildQueueView(t, id)).snapshot;
  }

  @Get('queues/:id/entries')
  list(@TenantId() t: string, @Param('id') id: string, @Query() q: ListEntriesQuery) {
    return this.query.list(t, id, q);
  }

  @Post('queues/:id/entries')
  async add(@TenantId() t: string, @Param('id') id: string, @Body() dto: AddEntryDto) {
    const r = await this.ops.join(t, id, dto, 'staff');
    return {
      entry: entryDto(r.entry),
      entryToken: r.token,
      entryUrl: this.tokens.url(r.token),
      position: r.position,
      etaMinutes: r.etaMinutes,
      possibleDuplicate: r.possibleDuplicate,
    };
  }

  @Post('queues/:id/call-next')
  @HttpCode(200)
  async callNext(@TenantId() t: string, @Param('id') id: string, @Body() dto: CallNextDto) {
    return entryDto(await this.ops.callNext(t, id, dto));
  }

  @Post('entries/:id/recall')
  @HttpCode(200)
  async recall(@TenantId() t: string, @Param('id') id: string) {
    return entryDto(await this.ops.act(t, id, 'recall'));
  }

  @Post('entries/:id/skip')
  @HttpCode(200)
  async skip(@TenantId() t: string, @Param('id') id: string) {
    return entryDto(await this.ops.act(t, id, 'skip'));
  }

  @Post('entries/:id/start')
  @HttpCode(200)
  async start(@TenantId() t: string, @Param('id') id: string, @Body() dto: StartDto) {
    return entryDto(await this.ops.act(t, id, 'start', { resourceId: dto.resourceId }));
  }

  @Post('entries/:id/serve')
  @HttpCode(200)
  async serve(@TenantId() t: string, @Param('id') id: string) {
    return entryDto(await this.ops.act(t, id, 'serve'));
  }

  @Post('entries/:id/cancel')
  @HttpCode(200)
  async cancel(@TenantId() t: string, @Param('id') id: string) {
    return entryDto(await this.ops.act(t, id, 'cancel', { actor: 'staff' }));
  }

  @Post('entries/:id/restore')
  @HttpCode(200)
  async restore(@TenantId() t: string, @Param('id') id: string, @Body() dto: RestoreDto) {
    return entryDto(await this.ops.act(t, id, 'restore', { placement: dto.placement ?? 'end' }));
  }

  @Patch('entries/:id')
  async patch(@TenantId() t: string, @Param('id') id: string, @Body() dto: PatchEntryDto) {
    return entryDto(await this.ops.patch(t, id, dto));
  }

  @Delete('entries/:id')
  anonymise(@TenantId() t: string, @Param('id') id: string) {
    return this.ops.anonymise(t, id, 'staff');
  }

  @Get('entries/:id/notifications')
  notificationsFor(@TenantId() t: string, @Param('id') id: string) {
    return this.notifications.listForEntry(t, id);
  }
}
