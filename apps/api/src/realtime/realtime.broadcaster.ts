import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { In } from '../database/odm';
import { Subscription } from 'rxjs';
import { QueueChanged, QueueEventsBus } from './queue-events.bus';
import { RealtimeGateway } from './realtime.gateway';
import { QueueEntry } from '../entries/queue-entry.entity';
import { QueueReadService } from '../entries/queue-read.service';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';

interface Pending {
  tenantId: string;
  entryIds: Set<string>;
  deleted: Set<string>;
  timer: NodeJS.Timeout;
}

const DEBOUNCE_MS = 150;

/**
 * Turns post-commit QueueChanged events into socket messages: one `queue:snapshot` per queue
 * (debounced to 150 ms) and an `entry:update` for every waiting entry plus the entries named in the event.
 * Errors are swallowed: broadcasting never affects the originating request.
 */
@Injectable()
export class RealtimeBroadcaster implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeBroadcaster.name);
  private sub?: Subscription;
  private readonly pending = new Map<string, Pending>();

  constructor(
    private readonly bus: QueueEventsBus,
    private readonly gateway: RealtimeGateway,
    private readonly read: QueueReadService,
    @InjectTenantRepo(QueueEntry) private readonly entries: TenantScopedRepository<QueueEntry>,
  ) {}

  onModuleInit() {
    this.sub = this.bus.events$.subscribe((e) => this.schedule(e));
  }

  onModuleDestroy() {
    this.sub?.unsubscribe();
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
  }

  private schedule(e: QueueChanged) {
    const existing = this.pending.get(e.queueId);
    if (existing) {
      e.entryIds.forEach((id) => existing.entryIds.add(id));
      e.deletedEntryIds?.forEach((id) => existing.deleted.add(id));
      return;
    }
    const p: Pending = {
      tenantId: e.tenantId,
      entryIds: new Set(e.entryIds),
      deleted: new Set(e.deletedEntryIds ?? []),
      timer: setTimeout(() => {
        this.pending.delete(e.queueId);
        this.flush(e.queueId, p).catch((err) => this.logger.warn(`Broadcast failed: ${err?.message}`));
      }, DEBOUNCE_MS),
    };
    this.pending.set(e.queueId, p);
  }

  async flush(queueId: string, p: Pending): Promise<void> {
    const server = this.gateway.server;
    if (!server) return;
    const view = await this.read.buildQueueView(p.tenantId, queueId);
    server.to(`queue:${queueId}`).emit('queue:snapshot', view.snapshot);

    for (const [id, v] of view.entries) {
      if (v.status === 'waiting' || p.entryIds.has(id)) server.to(`entry:${id}`).emit('entry:update', v);
    }
    // entries named in the event that are no longer active (served, cancelled, no-show, skipped)
    const inactive = [...p.entryIds].filter((id) => !view.entries.has(id) && !p.deleted.has(id));
    if (inactive.length) {
      const rows = await this.entries.find(p.tenantId, { where: { id: In(inactive) } });
      for (const row of rows) server.to(`entry:${row.id}`).emit('entry:update', this.read.terminalView(row, view));
    }
    for (const id of p.deleted) {
      server.to(`entry:${id}`).emit('entry:update', { status: 'deleted' });
      server.in(`entry:${id}`).disconnectSockets(true);
    }
  }
}
