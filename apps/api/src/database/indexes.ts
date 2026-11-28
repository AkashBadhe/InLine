import { CreateIndexesOptions, Db, IndexSpecification } from 'mongodb';

/**
 * All MongoDB indexes, created on startup (idempotent). Replaces the SQL migrations.
 *
 * Unique indexes keep the names of the old PostgreSQL constraints, because services map a
 * duplicate-key error to a user-facing message by that name (see duplicateKeyIndex()).
 * Case-insensitive uniqueness (old `lower(name)` indexes) uses a strength-2 collation.
 * Nullable fields are always stored, so `$type: 'string'` / `$type: 'null'` partial filters work.
 */
const CI = { locale: 'en', strength: 2 } as const;

interface IndexDef {
  collection: string;
  key: IndexSpecification;
  options: CreateIndexesOptions & { name: string };
}

const u = (collection: string, name: string, key: IndexSpecification, extra: CreateIndexesOptions = {}): IndexDef => ({
  collection,
  key,
  options: { name, unique: true, ...extra },
});
const i = (collection: string, name: string, key: IndexSpecification, extra: CreateIndexesOptions = {}): IndexDef => ({
  collection,
  key,
  options: { name, ...extra },
});

export const INDEXES: IndexDef[] = [
  // tenant + settings
  u('tenant', 'UQ_tenant_slug', { slug: 1 }),
  u('notification_setting', 'UQ_notification_setting_tenant', { tenantId: 1 }),

  // branch
  i('branch', 'IDX_branch_tenant_active', { tenantId: 1, isActive: 1 }),

  // users + refresh tokens
  u('app_user', 'UQ_app_user_email_lower', { email: 1 }, { collation: CI }),
  i('app_user', 'IDX_app_user_tenant_role', { tenantId: 1, role: 1 }),
  u('app_user', 'UQ_app_user_provider_id', { provider: 1, providerId: 1 }, { partialFilterExpression: { providerId: { $type: 'string' } } }),
  u('refresh_token', 'UQ_refresh_token_hash', { tokenHash: 1 }),
  i('refresh_token', 'IDX_refresh_token_user', { tenantId: 1, userId: 1 }),
  i('refresh_token', 'IDX_refresh_token_family', { familyId: 1 }),
  i('refresh_token', 'IDX_refresh_token_expires', { expiresAt: 1 }),

  // queues, services, resources
  u('queue', 'UQ_queue_slug', { slug: 1 }),
  i('queue', 'IDX_queue_tenant_branch', { tenantId: 1, branchId: 1 }),
  u('queue', 'UQ_queue_prefix_active_branch', { tenantId: 1, branchId: 1, ticketPrefix: 1 }, { partialFilterExpression: { isActive: true } }),
  i('service', 'IDX_service_queue', { tenantId: 1, queueId: 1, isActive: 1, sortOrder: 1 }),
  u('service', 'UQ_service_name_active', { tenantId: 1, queueId: 1, name: 1 }, { collation: CI, partialFilterExpression: { isActive: true } }),
  i('resource', 'IDX_resource_queue', { tenantId: 1, queueId: 1, isActive: 1 }),
  u('resource', 'UQ_resource_name_active', { tenantId: 1, queueId: 1, name: 1 }, { collation: CI, partialFilterExpression: { archivedAt: { $type: 'null' } } }),

  // queue entries
  u('queue_entry', 'UQ_queue_entry_number', { queueId: 1, businessDate: 1, displayNumber: 1 }),
  i('queue_entry', 'IDX_entry_hot', { tenantId: 1, queueId: 1, status: 1, queuedAt: 1, _id: 1 }),
  i('queue_entry', 'IDX_entry_queue_joined', { tenantId: 1, queueId: 1, joinedAt: 1 }),
  i('queue_entry', 'IDX_entry_branch_joined', { tenantId: 1, branchId: 1, joinedAt: 1 }),
  u('queue_entry', 'UQ_queue_entry_token_hash', { tokenHash: 1 }, { partialFilterExpression: { tokenHash: { $type: 'string' } } }),
  u('queue_entry', 'UQ_queue_entry_client_request', { queueId: 1, clientRequestId: 1 }, { partialFilterExpression: { clientRequestId: { $type: 'string' } } }),
  i('queue_entry', 'IDX_entry_noshow_deadline', { noShowDeadlineAt: 1 }, { partialFilterExpression: { status: 'called' } }),
  i('queue_entry', 'IDX_entry_phone', { tenantId: 1, phone: 1 }, { partialFilterExpression: { phone: { $type: 'string' } } }),

  // notifications + push
  i('push_subscription', 'IDX_push_entry', { tenantId: 1, entryId: 1 }),
  u('push_subscription', 'UQ_push_entry_endpoint', { entryId: 1, endpoint: 1 }),
  i('notification', 'IDX_notification_entry', { tenantId: 1, entryId: 1 }),
  i('notification', 'IDX_notification_status', { tenantId: 1, status: 1, createdAt: 1 }),
  u('notification', 'UQ_notification_idempotency', { entryId: 1, type: 1, channel: 1, sequence: 1 }),

  // jobs. Dedupe: `dedupeActive` holds the dedupe key while a job must stay unique
  // (pending, or any non-dead state for cleanup jobs), and null otherwise.
  i('job', 'IDX_job_status_run', { status: 1, runAt: 1 }),
  i('job', 'IDX_job_tenant_type', { tenantId: 1, type: 1 }),
  u('job', 'UQ_job_dedupe', { dedupeActive: 1 }, { partialFilterExpression: { dedupeActive: { $type: 'string' } } }),

  // error log
  i('error_log', 'IDX_error_log_tenant_created', { tenantId: 1, createdAt: -1 }),
];

/** Creates any missing index. Returns the number of index definitions checked. */
export async function ensureIndexes(db: Db): Promise<number> {
  const byCollection = new Map<string, IndexDef[]>();
  for (const d of INDEXES) byCollection.set(d.collection, [...(byCollection.get(d.collection) ?? []), d]);
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  for (const [name, defs] of byCollection) {
    // collections must exist before multi-document transactions write to them
    if (!existing.has(name)) await db.createCollection(name).catch(() => undefined);
    for (const d of defs) await db.collection(name).createIndex(d.key, d.options);
  }
  return INDEXES.length;
}
