import { Injectable } from '@nestjs/common';
import { InjectRepository } from '../database/odm.module';
import { Repository } from '../database/odm';
import { Queue } from '../queue/queue.entity';
import { QueueEntry } from '../entries/queue-entry.entity';

/**
 * Pre-tenant lookups for public routes: the visitor holds a slug or an entry token,
 * and the tenant is derived from the row. Single row or null, no lists, no writes.
 * Callers take `row.tenantId` and use the scoped services from there on.
 */
@Injectable()
export class PublicResolver {
  constructor(
    @InjectRepository(Queue) private readonly queues: Repository<Queue>,
    @InjectRepository(QueueEntry) private readonly entries: Repository<QueueEntry>,
  ) {}

  queueBySlug(slug: string): Promise<Queue | null> {
    return this.queues.findOne({ where: { slug } });
  }

  entryByTokenHash(hash: string): Promise<QueueEntry | null> {
    return this.entries.findOne({ where: { tokenHash: hash } });
  }
}
