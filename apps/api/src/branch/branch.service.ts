import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Branch } from './branch.entity';
import { CreateBranchDto, UpdateBranchDto } from './branch.dto';
import { Queue } from '../queue/queue.entity';
import { badRequest, conflict, ErrorCodes } from '../common/error-codes';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';
import { normalizePhone } from '../common/util/phone';

@Injectable()
export class BranchService {
  constructor(
    private readonly config: ConfigService,
    @InjectTenantRepo(Branch) private readonly branches: TenantScopedRepository<Branch>,
    @InjectTenantRepo(Queue) private readonly queues: TenantScopedRepository<Queue>,
  ) {}

  private phone(raw?: string): string | null | undefined {
    if (raw === undefined) return undefined;
    if (raw === '') return null;
    const p = normalizePhone(raw, this.config.get<string>('i18n.defaultPhoneCountryCode'));
    if (!p) throw badRequest(ErrorCodes.PHONE_INVALID, 'Invalid phone number');
    return p;
  }

  list(tenantId: string) {
    return this.branches.find(tenantId, { order: { createdAt: 'ASC' } });
  }

  get(tenantId: string, id: string) {
    return this.branches.getById(tenantId, id);
  }

  async create(tenantId: string, dto: CreateBranchDto) {
    const count = await this.branches.count(tenantId);
    if (count >= this.config.get<number>('limits.branches')) {
      throw conflict(ErrorCodes.LIMIT_REACHED, 'Branch limit reached');
    }
    return this.branches.save(
      tenantId,
      this.branches.create(tenantId, { name: dto.name, address: dto.address ?? null, phone: this.phone(dto.phone) ?? null }),
    );
  }

  async update(tenantId: string, id: string, dto: UpdateBranchDto) {
    const b = await this.branches.getById(tenantId, id);
    if (dto.name !== undefined) b.name = dto.name;
    if (dto.address !== undefined) b.address = dto.address || null;
    if (dto.phone !== undefined) b.phone = this.phone(dto.phone) ?? null;
    if (dto.isActive !== undefined) b.isActive = dto.isActive;
    return this.branches.save(tenantId, b);
  }

  async remove(tenantId: string, id: string) {
    await this.branches.getById(tenantId, id);
    if ((await this.queues.count(tenantId, { branchId: id })) > 0) {
      throw conflict(ErrorCodes.HAS_QUEUES, 'Branch still has queues');
    }
    await this.branches.remove(tenantId, id);
    return { deleted: true };
  }
}
