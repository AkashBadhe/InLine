import { Injectable } from '@nestjs/common';
import { InjectRepository } from '../database/odm.module';
import { Repository } from '../database/odm';
import { Job } from './job.entity';
import { isUuid } from '../common/tenancy/tenant-scoped.repository';

/** Diagnostic lookup only (the runner's claimed job already carries its tenantId). */
@Injectable()
export class JobResolver {
  constructor(@InjectRepository(Job) private readonly jobs: Repository<Job>) {}

  jobById(id: string): Promise<Job | null> {
    if (!isUuid(id)) return Promise.resolve(null);
    return this.jobs.findOne({ where: { id } });
  }
}
