import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from '../database/odm';
import * as bcrypt from 'bcrypt';
import { User, UserRole } from './user.entity';
import { CreateStaffDto, UpdateStaffDto } from './dto/staff.dto';
import { AuthenticatedUser } from '../auth/auth-user';
import { AuthService } from '../auth/auth.service';
import { CodedException, conflict, ErrorCodes } from '../common/error-codes';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';
import { pgConstraint, pgErrorCode, runInTransaction } from '../common/tx/run-in-transaction';
import { assertPassword } from '../common/util/input-validation';

const view = (u: User) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  isActive: u.isActive,
  lastLoginAt: u.lastLoginAt,
  createdAt: u.createdAt,
});

@Injectable()
export class StaffService {
  constructor(
    private readonly ds: DataSource,
    private readonly config: ConfigService,
    private readonly auth: AuthService,
    @InjectTenantRepo(User) private readonly users: TenantScopedRepository<User>,
  ) {}

  private forbid(): never {
    throw new CodedException(403, ErrorCodes.FORBIDDEN, 'Insufficient permissions');
  }

  /** owner manages anyone; manager manages only users whose role is `staff`. */
  private assertCanManage(actor: AuthenticatedUser, target: Pick<User, 'role'>, newRole?: UserRole): void {
    if (actor.role === 'owner') return;
    if (actor.role === 'manager' && target.role === 'staff' && (newRole === undefined || newRole === 'staff')) return;
    this.forbid();
  }

  async list(tenantId: string) {
    const rows = await this.users.find(tenantId, { order: { createdAt: 'ASC' } });
    return rows.map(view);
  }

  async create(actor: AuthenticatedUser, dto: CreateStaffDto) {
    this.assertCanManage(actor, { role: dto.role }, dto.role);
    assertPassword(dto.password);
    const hash = await bcrypt.hash(dto.password, this.config.get<number>('security.bcryptRounds'));
    try {
      const saved = await this.users.save(
        actor.tenantId,
        this.users.create(actor.tenantId, { email: dto.email, name: dto.name, role: dto.role, passwordHash: hash }),
      );
      return view(saved);
    } catch (err) {
      if (pgErrorCode(err) === '23505' && pgConstraint(err) === 'UQ_app_user_email_lower') {
        throw conflict(ErrorCodes.EMAIL_TAKEN, 'Email is already registered');
      }
      throw err;
    }
  }

  async update(actor: AuthenticatedUser, id: string, dto: UpdateStaffDto) {
    const result = await runInTransaction(this.ds, async (manager) => {
      const repo = this.users.withManager(manager);
      // Serialise owner changes: lock the tenant's owner rows first
      const owners = await repo.find(actor.tenantId, { where: { role: 'owner' }, lock: { mode: 'pessimistic_write' } });
      const target = await repo.getById(actor.tenantId, id);
      this.assertCanManage(actor, target, dto.role);
      if (target.id === actor.userId && ((dto.role && dto.role !== target.role) || dto.isActive === false)) {
        this.forbid();
      }
      const wasActiveOwner = target.role === 'owner' && target.isActive;
      const stillActiveOwner = (dto.role ?? target.role) === 'owner' && (dto.isActive ?? target.isActive);
      if (wasActiveOwner && !stillActiveOwner) {
        const otherActive = owners.filter((o) => o.id !== target.id && o.isActive).length;
        if (otherActive === 0) throw conflict(ErrorCodes.LAST_OWNER, 'The last active owner cannot be changed');
      }
      const deactivated = dto.isActive === false && target.isActive;
      if (dto.name !== undefined) target.name = dto.name;
      if (dto.role !== undefined) target.role = dto.role;
      if (dto.isActive !== undefined) target.isActive = dto.isActive;
      const saved = await repo.save(actor.tenantId, target);
      return { saved, deactivated };
    });
    if (result.deactivated) await this.auth.revokeAllForUser(actor.tenantId, id);
    return view(result.saved);
  }

  async resetPassword(actor: AuthenticatedUser, id: string, password: string) {
    const target = await this.users.getById(actor.tenantId, id);
    this.assertCanManage(actor, target);
    assertPassword(password);
    const hash = await bcrypt.hash(password, this.config.get<number>('security.bcryptRounds'));
    await this.users.update(actor.tenantId, id, { passwordHash: hash });
    await this.auth.revokeAllForUser(actor.tenantId, id);
    return { reset: true };
  }

  /** DELETE deactivates (same rules as update isActive=false). */
  async deactivate(actor: AuthenticatedUser, id: string) {
    await this.update(actor, id, { isActive: false });
    return { deactivated: true };
  }
}
