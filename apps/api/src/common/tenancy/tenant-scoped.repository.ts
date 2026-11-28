import { EntityManager, FindManyOptions, FindOneOptions, FindOptionsWhere, ObjectLiteral, Repository, SelectQueryBuilder } from 'typeorm';
import { notFound } from '../error-codes';

export class TenantMismatchError extends Error {
  constructor() {
    super('Entity tenant does not match the caller tenant');
  }
}

type Base = { id: string; tenantId: string } & ObjectLiteral;

/**
 * Every method takes `tenantId` first and merges it into the query, so services never
 * issue an unscoped query. Services inject this instead of `Repository<E>`.
 */
export class TenantScopedRepository<E extends Base> {
  constructor(private readonly repo: Repository<E>) {}

  private merge(tenantId: string, where?: FindOptionsWhere<E> | FindOptionsWhere<E>[]): FindOptionsWhere<E>[] | FindOptionsWhere<E> {
    if (Array.isArray(where) && where.length) {
      return where.map((w) => ({ ...w, tenantId }) as FindOptionsWhere<E>);
    }
    return { ...((where as object) ?? {}), tenantId } as FindOptionsWhere<E>;
  }

  find(tenantId: string, opts: FindManyOptions<E> = {}): Promise<E[]> {
    return this.repo.find({ ...opts, where: this.merge(tenantId, opts.where as any) });
  }

  findOne(tenantId: string, opts: FindOneOptions<E> = {}): Promise<E | null> {
    return this.repo.findOne({ ...opts, where: this.merge(tenantId, opts.where as any) });
  }

  count(tenantId: string, where?: FindOptionsWhere<E>): Promise<number> {
    return this.repo.count({ where: this.merge(tenantId, where) });
  }

  findById(tenantId: string, id: string): Promise<E | null> {
    if (!isUuid(id)) return Promise.resolve(null);
    return this.repo.findOne({ where: { id, tenantId } as unknown as FindOptionsWhere<E> });
  }

  async getById(tenantId: string, id: string): Promise<E> {
    const row = await this.findById(tenantId, id);
    if (!row) throw notFound();
    return row;
  }

  create(tenantId: string, partial: Partial<E>): E {
    return this.repo.create({ ...partial, tenantId } as any) as unknown as E;
  }

  async save(tenantId: string, entity: E): Promise<E> {
    if (entity.tenantId !== tenantId) throw new TenantMismatchError();
    return this.repo.save(entity as any) as unknown as Promise<E>;
  }

  async update(tenantId: string, id: string, patch: Partial<E>): Promise<void> {
    const { id: _i, tenantId: _t, ...rest } = patch as any;
    if (!isUuid(id)) throw notFound();
    const res = await this.repo.update({ id, tenantId } as any, rest);
    if (!res.affected) throw notFound();
  }

  /** Bulk update restricted to the tenant; returns affected row count. */
  async updateMany(tenantId: string, where: FindOptionsWhere<E>, patch: Partial<E>): Promise<number> {
    const { id: _i, tenantId: _t, ...rest } = patch as any;
    const res = await this.repo.update({ ...(where as object), tenantId } as any, rest);
    return res.affected ?? 0;
  }

  /** Bulk delete restricted to the tenant; returns affected row count. */
  async removeMany(tenantId: string, where: FindOptionsWhere<E>): Promise<number> {
    const res = await this.repo.delete({ ...(where as object), tenantId } as any);
    return res.affected ?? 0;
  }

  async remove(tenantId: string, id: string): Promise<void> {
    if (!isUuid(id)) throw notFound();
    const res = await this.repo.delete({ id, tenantId } as any);
    if (!res.affected) throw notFound();
  }

  qb(alias: string, tenantId: string): SelectQueryBuilder<E> {
    return this.repo.createQueryBuilder(alias).where(`${alias}.tenant_id = :tenantId`, { tenantId });
  }

  withManager(manager: EntityManager): TenantScopedRepository<E> {
    return new TenantScopedRepository<E>(manager.getRepository<E>(this.repo.target));
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}
