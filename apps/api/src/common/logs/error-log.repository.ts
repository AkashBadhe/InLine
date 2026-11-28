import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ErrorLog } from '../entities/error-log.entity';

@Injectable()
export class ErrorLogRepository {
  constructor(@InjectRepository(ErrorLog) private readonly repo: Repository<ErrorLog>) {}

  /** Best effort; callers swallow failures. */
  async write(row: Partial<ErrorLog>): Promise<void> {
    await this.repo.insert(row as any);
  }

  /** Tenant's own logs only. */
  listForTenant(tenantId: string, limit: number): Promise<ErrorLog[]> {
    return this.repo.find({ where: { tenantId }, order: { createdAt: 'DESC' }, take: limit });
  }
}
