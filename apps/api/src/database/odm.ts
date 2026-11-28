/**
 * Minimal object-document mapper over the official MongoDB driver.
 *
 * It keeps the small part of the TypeORM API this codebase uses (entity decorators,
 * Repository.find/findOne/count/save/update/delete, In/IsNull/... operators, transactions
 * through an EntityManager), so services did not have to be rewritten when the database
 * moved from PostgreSQL to MongoDB.
 *
 * Conventions:
 *  - Primary keys are UUID strings stored as `_id` (exposed as `id`).
 *  - Documents use the entity's camelCase property names.
 *  - Nullable columns are always written (as null), so partial indexes can use $type: 'null'.
 */
import { randomBytes } from 'crypto';
import {
  ClientSession,
  Collection,
  Db,
  Document,
  Filter,
  MongoClient,
  MongoServerError,
  Sort,
  TransactionOptions,
} from 'mongodb';

// ---------------------------------------------------------------------------
// Ids: UUIDv7 (time-ordered)
// ---------------------------------------------------------------------------

let lastMs = 0;
let seq = 0;

/**
 * RFC 9562 UUIDv7: 48-bit Unix ms timestamp, then a 12-bit counter, then random bits.
 * Ids sort in creation order (monotonic within this process), which gives the queue engine a
 * fair tie-break when two customers join in the same millisecond, and keeps index inserts local.
 */
export function uuidv7(): string {
  let ms = Date.now();
  if (ms <= lastMs) {
    seq++;
    if (seq > 0xfff) {
      // counter exhausted within one ms: borrow the next millisecond
      lastMs++;
      seq = 0;
    }
    ms = lastMs;
  } else {
    lastMs = ms;
    seq = 0;
  }
  const b = randomBytes(16);
  b[0] = (ms / 2 ** 40) & 0xff;
  b[1] = (ms / 2 ** 32) & 0xff;
  b[2] = (ms >>> 24) & 0xff;
  b[3] = (ms >>> 16) & 0xff;
  b[4] = (ms >>> 8) & 0xff;
  b[5] = ms & 0xff;
  b[6] = 0x70 | ((seq >>> 8) & 0x0f); // version 7 + counter high bits
  b[7] = seq & 0xff;
  b[8] = 0x80 | (b[8] & 0x3f); // RFC 4122 variant
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

type DefaultValue = unknown | (() => unknown);

interface ColumnMeta {
  prop: string;
  nullable: boolean;
  default?: DefaultValue;
  kind: 'column' | 'id' | 'pk' | 'created' | 'updated';
}

export interface EntityMeta {
  target: Function;
  collection: string;
  columns: Map<string, ColumnMeta>;
  /** 'uuid' = generated `id` stored as _id; 'composite' = natural key columns (no `id`). */
  pkKind: 'uuid' | 'composite';
  pkProps: string[];
}

const pending = new Map<Function, Map<string, ColumnMeta>>();
const registry = new Map<Function, EntityMeta>();

function columnsOf(target: Function): Map<string, ColumnMeta> {
  let cols = pending.get(target);
  if (!cols) {
    cols = new Map();
    pending.set(target, cols);
  }
  return cols;
}

export function metaOf(target: Function): EntityMeta {
  const m = registry.get(target);
  if (!m) throw new Error(`${target.name} is not decorated with @Entity`);
  return m;
}

export function registeredEntities(): EntityMeta[] {
  return [...registry.values()];
}

// ---------------------------------------------------------------------------
// Decorators (TypeORM-compatible names; database type options are ignored)
// ---------------------------------------------------------------------------

interface ColumnOptions {
  nullable?: boolean;
  default?: DefaultValue;
  /** Database type hints (type, length, precision, array, ...) are accepted and ignored. */
  [hint: string]: unknown;
}

export function Entity(collection: string): ClassDecorator {
  return (target) => {
    const columns = columnsOf(target);
    const pkProps = [...columns.values()].filter((c) => c.kind === 'id' || c.kind === 'pk').map((c) => c.prop);
    const pkKind = [...columns.values()].some((c) => c.kind === 'id') ? 'uuid' : 'composite';
    registry.set(target, { target, collection, columns, pkKind, pkProps });
  };
}

const prop = (meta: Omit<ColumnMeta, 'prop'>): PropertyDecorator => (target, key) => {
  columnsOf(target.constructor).set(String(key), { prop: String(key), ...meta });
};

export const Column = (opts: ColumnOptions = {}): PropertyDecorator =>
  prop({ kind: 'column', nullable: !!opts.nullable, default: opts.default });
export const PrimaryGeneratedColumn = (_strategy?: string): PropertyDecorator => prop({ kind: 'id', nullable: false });
export const PrimaryColumn = (_opts?: ColumnOptions): PropertyDecorator => prop({ kind: 'pk', nullable: false });
export const CreateDateColumn = (_opts?: ColumnOptions): PropertyDecorator => prop({ kind: 'created', nullable: false });
export const UpdateDateColumn = (_opts?: ColumnOptions): PropertyDecorator => prop({ kind: 'updated', nullable: false });

// ---------------------------------------------------------------------------
// Find operators
// ---------------------------------------------------------------------------

export class FindOperator<T = unknown> {
  constructor(
    readonly kind: 'in' | 'isNull' | 'not' | 'lt' | 'lte' | 'gt' | 'gte' | 'between',
    readonly value?: T,
    readonly value2?: T,
  ) {}

  toMongo(): unknown {
    switch (this.kind) {
      case 'in':
        return { $in: this.value as unknown[] };
      case 'isNull':
        return null; // matches null and missing
      case 'not': {
        const v = this.value instanceof FindOperator ? this.value.toMongo() : this.value;
        return v === null ? { $ne: null } : { $not: isOperatorDoc(v) ? v : { $eq: v } };
      }
      case 'lt':
        return { $lt: this.value };
      case 'lte':
        return { $lte: this.value };
      case 'gt':
        return { $gt: this.value };
      case 'gte':
        return { $gte: this.value };
      case 'between':
        return { $gte: this.value, $lte: this.value2 };
    }
  }
}

const isOperatorDoc = (v: unknown): boolean =>
  !!v && typeof v === 'object' && !(v instanceof Date) && Object.keys(v as object).some((k) => k.startsWith('$'));

export const In = <T>(values: readonly T[] | T[]) => new FindOperator<any>('in', [...values]);
export const IsNull = () => new FindOperator<any>('isNull');
export const Not = <T>(value: T | FindOperator<T>) => new FindOperator<any>('not', value);
export const LessThan = <T>(value: T) => new FindOperator<any>('lt', value);
export const LessThanOrEqual = <T>(value: T) => new FindOperator<any>('lte', value);
export const MoreThan = <T>(value: T) => new FindOperator<any>('gt', value);
export const MoreThanOrEqual = <T>(value: T) => new FindOperator<any>('gte', value);
export const Between = <T>(a: T, b: T) => new FindOperator<any>('between', a, b);

// ---------------------------------------------------------------------------
// Option types (subset of TypeORM's)
// ---------------------------------------------------------------------------

export type ObjectLiteral = Record<string, any>;
type WhereValue<V> = V | FindOperator<any> | null;
export type FindOptionsWhere<E> = { [K in keyof E]?: WhereValue<E[K]> };
export type FindOptionsOrder<E> = { [K in keyof E]?: 'ASC' | 'DESC' | 'asc' | 'desc' | 1 | -1 };

export interface FindOneOptions<E> {
  where?: FindOptionsWhere<E> | FindOptionsWhere<E>[];
  order?: FindOptionsOrder<E>;
  select?: (keyof E)[] | Partial<Record<keyof E, boolean>>;
  /** Pessimistic write lock: inside a transaction the matched documents are touched so concurrent writers conflict and retry. */
  lock?: { mode: 'pessimistic_write' | 'pessimistic_read' | string };
}

export interface FindManyOptions<E> extends FindOneOptions<E> {
  take?: number;
  skip?: number;
}

export interface UpdateResult {
  affected: number;
}

// ---------------------------------------------------------------------------
// Conversion helpers
// ---------------------------------------------------------------------------

const keyToField = (k: string): string => (k === 'id' ? '_id' : k);

export function toFilter<E>(where?: FindOptionsWhere<E> | FindOptionsWhere<E>[]): Filter<Document> {
  if (!where) return {};
  if (Array.isArray(where)) {
    const parts = where.map((w) => toFilter(w)).filter((f) => Object.keys(f).length);
    if (!parts.length) return {};
    return parts.length === 1 ? parts[0] : { $or: parts };
  }
  const out: Document = {};
  for (const [k, v] of Object.entries(where as object)) {
    if (v === undefined) continue; // TypeORM ignores undefined conditions
    out[keyToField(k)] = v instanceof FindOperator ? v.toMongo() : v;
  }
  return out;
}

export function toSort<E>(order?: FindOptionsOrder<E>): Sort | undefined {
  if (!order) return undefined;
  const s: Record<string, 1 | -1> = {};
  for (const [k, v] of Object.entries(order as object)) {
    s[keyToField(k)] = v === 'DESC' || v === 'desc' || v === -1 ? -1 : 1;
  }
  return s;
}

function toProjection<E>(select?: FindOneOptions<E>['select']): Document | undefined {
  if (!select) return undefined;
  const keys = Array.isArray(select) ? select.map(String) : Object.entries(select).filter(([, on]) => on).map(([k]) => k);
  const p: Document = { _id: 1 };
  for (const k of keys) p[keyToField(k)] = 1;
  return p;
}

function resolveDefault(d: DefaultValue): unknown {
  if (typeof d === 'function') return (d as () => unknown)();
  if (Array.isArray(d)) return [...d];
  if (d && typeof d === 'object' && !(d instanceof Date)) return { ...(d as object) };
  return d;
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export class Repository<E extends ObjectLiteral> {
  readonly meta: EntityMeta;

  constructor(
    readonly target: new () => E,
    private readonly db: Db,
    private readonly session?: ClientSession,
  ) {
    this.meta = metaOf(target);
  }

  /** Native collection, for the few aggregation / atomic-update call sites. */
  get collection(): Collection<Document> {
    return this.db.collection(this.meta.collection);
  }

  get opts(): { session?: ClientSession } {
    return this.session ? { session: this.session } : {};
  }

  withSession(session?: ClientSession): Repository<E> {
    return new Repository(this.target, this.db, session);
  }

  /** Document -> entity instance (`_id` becomes `id`; missing nullable columns become null). */
  hydrate(doc: Document | null): E | null {
    if (!doc) return null;
    const e = new this.target() as any;
    for (const c of this.meta.columns.values()) {
      if (c.kind === 'id') e[c.prop] = doc._id;
      else if (c.prop in doc) e[c.prop] = doc[c.prop];
      else if (c.nullable) e[c.prop] = null;
    }
    return e as E;
  }

  /** Entity -> document (`id` becomes `_id`; nullable columns are written as null). */
  dehydrate(entity: Partial<E>): Document {
    const doc: Document = {};
    for (const c of this.meta.columns.values()) {
      const v = (entity as any)[c.prop];
      if (c.kind === 'id') {
        if (v !== undefined) doc._id = v;
        continue;
      }
      if (v !== undefined) doc[c.prop] = v;
      else if (c.nullable) doc[c.prop] = null;
    }
    if (this.meta.pkKind === 'composite') doc._id = this.compositeId(entity);
    return doc;
  }

  private compositeId(entity: Partial<E>): string {
    return this.meta.pkProps.map((p) => String((entity as any)[p])).join('|');
  }

  /** New instance with column defaults applied (TypeORM's create). */
  create(partial: Partial<E> = {}): E {
    const e = new this.target() as any;
    for (const c of this.meta.columns.values()) {
      if (c.default !== undefined) e[c.prop] = resolveDefault(c.default);
      else if (c.nullable) e[c.prop] = null;
    }
    for (const [k, v] of Object.entries(partial)) if (v !== undefined) e[k] = v;
    return e as E;
  }

  async find(o: FindManyOptions<E> = {}): Promise<E[]> {
    const cursor = this.collection.find(toFilter(o.where), { ...this.opts, projection: toProjection(o.select) });
    const sort = toSort(o.order);
    if (sort) cursor.sort(sort);
    if (o.skip) cursor.skip(o.skip);
    if (o.take) cursor.limit(o.take);
    const rows = (await cursor.toArray()).map((d) => this.hydrate(d) as E);
    await this.applyLock(o, rows);
    return rows;
  }

  async findOne(o: FindOneOptions<E> = {}): Promise<E | null> {
    const rows = await this.find({ ...o, take: 1 });
    return rows[0] ?? null;
  }

  findOneBy(where: FindOptionsWhere<E> | FindOptionsWhere<E>[]): Promise<E | null> {
    return this.findOne({ where });
  }

  findBy(where: FindOptionsWhere<E> | FindOptionsWhere<E>[]): Promise<E[]> {
    return this.find({ where });
  }

  count(o: { where?: FindOptionsWhere<E> | FindOptionsWhere<E>[] } = {}): Promise<number> {
    return this.collection.countDocuments(toFilter(o.where), this.opts);
  }

  async exists(o: { where?: FindOptionsWhere<E> | FindOptionsWhere<E>[] } = {}): Promise<boolean> {
    return (await this.collection.findOne(toFilter(o.where), { ...this.opts, projection: { _id: 1 } })) !== null;
  }

  /** Insert or replace by primary key. Generates `id`, `createdAt`, `updatedAt`. */
  async save<T extends E | E[]>(entityOrList: T): Promise<T> {
    if (Array.isArray(entityOrList)) {
      for (const e of entityOrList) await this.saveOne(e);
      return entityOrList;
    }
    await this.saveOne(entityOrList as E);
    return entityOrList;
  }

  private async saveOne(entity: E): Promise<E> {
    const e = entity as any;
    const now = new Date();
    for (const c of this.meta.columns.values()) {
      if (c.kind === 'id' && !e[c.prop]) e[c.prop] = uuidv7();
      if (c.kind === 'created' && !e[c.prop]) e[c.prop] = now;
      if (c.kind === 'updated') e[c.prop] = now;
      if (c.kind === 'column' && e[c.prop] === undefined && c.default !== undefined) e[c.prop] = resolveDefault(c.default);
    }
    const doc = this.dehydrate(e);
    await this.collection.replaceOne({ _id: doc._id }, doc, { ...this.opts, upsert: true });
    return entity;
  }

  /** Insert only (fails with a duplicate-key error if the key exists). */
  async insert(entity: Partial<E>): Promise<E> {
    const e = this.create(entity) as any;
    const now = new Date();
    for (const c of this.meta.columns.values()) {
      if (c.kind === 'id' && !e[c.prop]) e[c.prop] = uuidv7();
      if ((c.kind === 'created' || c.kind === 'updated') && !e[c.prop]) e[c.prop] = now;
    }
    await this.collection.insertOne(this.dehydrate(e), this.opts);
    return e as E;
  }

  async update(where: FindOptionsWhere<E> | string, patch: Partial<E>): Promise<UpdateResult> {
    const filter = (typeof where === 'string' ? { _id: where } : toFilter(where)) as Filter<Document>;
    const $set = this.setDoc(patch);
    if (!Object.keys($set).length) return { affected: await this.collection.countDocuments(filter, this.opts) };
    const res = await this.collection.updateMany(filter, { $set }, this.opts);
    return { affected: res.matchedCount };
  }

  async delete(where: FindOptionsWhere<E> | string): Promise<UpdateResult> {
    const filter = (typeof where === 'string' ? { _id: where } : toFilter(where)) as Filter<Document>;
    const res = await this.collection.deleteMany(filter, this.opts);
    return { affected: res.deletedCount };
  }

  /** $set document for a partial update (adds updatedAt when the entity has one). */
  setDoc(patch: Partial<E>): Document {
    const $set: Document = {};
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || k === 'id') continue;
      $set[k] = v;
    }
    for (const c of this.meta.columns.values()) if (c.kind === 'updated' && Object.keys($set).length) $set[c.prop] = new Date();
    return $set;
  }

  /**
   * TypeORM `lock: { mode: 'pessimistic_write' }` emulation. Inside a transaction we write a
   * counter on every matched document: two transactions doing this on the same document get a
   * WriteConflict, and the loser is retried by runInTransaction / withTransaction.
   */
  private async applyLock(o: FindOneOptions<E>, rows: E[]): Promise<void> {
    if (!o.lock || !this.session || !rows.length) return;
    const ids = rows.map((r) => this.dehydrate(r)._id);
    await this.collection.updateMany({ _id: { $in: ids } }, { $inc: { __lock: 1 } }, this.opts);
  }
}

// ---------------------------------------------------------------------------
// DataSource / EntityManager (transactions)
// ---------------------------------------------------------------------------

const TX_OPTIONS: TransactionOptions = {
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  readPreference: 'primary',
};

export class EntityManager {
  constructor(
    readonly db: Db,
    readonly session?: ClientSession,
  ) {}

  getRepository<E extends ObjectLiteral>(target: new () => E): Repository<E> {
    return new Repository(target, this.db, this.session);
  }

  collection(name: string): Collection<Document> {
    return this.db.collection(name);
  }

  /** Spread into native driver calls so they join the transaction. */
  get opts(): { session?: ClientSession } {
    return this.session ? { session: this.session } : {};
  }

  /** Nested transaction call: joins the current one (MongoDB has no savepoints). */
  transaction<T>(fn: (manager: EntityManager) => Promise<T>): Promise<T> {
    return fn(this);
  }
}

export class DataSource {
  readonly manager: EntityManager;

  constructor(
    readonly client: MongoClient,
    readonly db: Db,
  ) {
    this.manager = new EntityManager(db);
  }

  getRepository<E extends ObjectLiteral>(target: new () => E): Repository<E> {
    return new Repository(target, this.db);
  }

  collection(name: string): Collection<Document> {
    return this.db.collection(name);
  }

  /**
   * Runs `fn` in a multi-document transaction. The driver retries the whole callback on
   * TransientTransactionError (e.g. write conflicts) and retries the commit on
   * UnknownTransactionCommitResult, so `fn` must not have side effects outside the database.
   */
  async transaction<T>(fn: (manager: EntityManager) => Promise<T>): Promise<T> {
    const session = this.client.startSession();
    try {
      let result!: T;
      await session.withTransaction(async () => {
        result = await fn(new EntityManager(this.db, session));
      }, TX_OPTIONS);
      return result;
    } finally {
      await session.endSession();
    }
  }

  async ping(): Promise<void> {
    await this.db.command({ ping: 1 });
  }
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Duplicate-key error (E11000)? */
export function isDuplicateKey(err: unknown): err is MongoServerError {
  return err instanceof MongoServerError ? err.code === 11000 : (err as any)?.code === 11000;
}

/** Name of the unique index that a duplicate-key error violated, if it can be determined. */
export function duplicateKeyIndex(err: unknown): string | undefined {
  const msg: string = (err as any)?.errmsg ?? (err as any)?.message ?? '';
  const m = /index: (\S+)/.exec(msg);
  return m?.[1];
}

/** Transaction write conflict / transient error that is safe to retry. */
export function isRetryableTxError(err: unknown): boolean {
  const e = err as any;
  return (
    e?.code === 112 || // WriteConflict
    e?.code === 251 || // NoSuchTransaction (aborted by a concurrent conflict)
    (typeof e?.hasErrorLabel === 'function' && e.hasErrorLabel('TransientTransactionError'))
  );
}
