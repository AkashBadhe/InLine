import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { ensureSchema } from '../src/database/migrate';
import { dropSchema, newSchemaName, options, testUrl } from './db';

const NAMES = ['InitialCore1700000000001', 'QueueEngine1700000000002', 'NotificationsAndJobs1700000000003', 'UserOAuthColumns1700000000004'];

describe('migrations', () => {
  const url = testUrl();
  let schema: string;
  let ds: DataSource;

  const tables = async (s: string) =>
    (
      await ds.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY 1`, [s])
    ).map((r: any) => r.table_name as string);

  beforeEach(async () => {
    schema = newSchemaName();
    ds = new DataSource(options(url, schema));
    await ds.initialize();
    await ensureSchema(ds, schema);
  });

  afterEach(async () => {
    await ds.destroy().catch(() => undefined);
    await dropSchema(url, schema);
  });

  it('up, no-op rerun, revert x4, up again; nothing leaks into public', async () => {
    const applied = await ds.runMigrations({ transaction: 'each' });
    expect(applied.map((m) => m.name)).toEqual(NAMES);
    expect(await tables(schema)).toEqual(
      expect.arrayContaining([
        'tenant', 'branch', 'app_user', 'refresh_token', 'error_log', 'notification_setting',
        'queue', 'service', 'resource', 'queue_ticket_counter', 'queue_entry',
        'push_subscription', 'notification', 'job', 'migrations',
      ]),
    );

    expect(await ds.runMigrations({ transaction: 'each' })).toEqual([]);

    // none of our tables is in public
    const inPublic = await ds.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1)`,
      [['tenant', 'queue', 'queue_entry', 'job', 'app_user']],
    );
    expect(inPublic).toEqual([]);

    for (let i = 0; i < 4; i++) await ds.undoLastMigration({ transaction: 'each' });
    expect(await tables(schema)).toEqual(['migrations']);

    expect((await ds.runMigrations({ transaction: 'each' })).map((m) => m.name)).toEqual(NAMES);
  });

  it('entities match the schema: every mapped column is selectable', async () => {
    await ds.runMigrations({ transaction: 'each' });
    for (const meta of ds.entityMetadatas) {
      const cols = meta.columns.map((c) => `"${c.databaseName}"`).join(', ');
      await expect(ds.query(`SELECT ${cols} FROM "${meta.tableName}" LIMIT 1`)).resolves.toBeDefined();
    }
  });

  it('revoke block is skipped cleanly when anon/authenticated roles do not exist', async () => {
    const exists = await ds.query(`SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated')`);
    expect(exists).toEqual([]);
    await expect(ds.runMigrations({ transaction: 'each' })).resolves.toHaveLength(4);
  });

  it('revoke block removes grants from anon/authenticated when the roles exist', async () => {
    const admin = new Client({ connectionString: url });
    await admin.connect();
    try {
      await admin.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF; END $$`);
      await admin.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END $$`);
    } catch {
      await admin.end();
      return; // role creation not permitted for this user: nothing to assert
    }
    try {
      await admin.query(`GRANT USAGE ON SCHEMA "${schema}" TO anon, authenticated`);
      await ds.runMigrations({ transaction: 'each' });
      const grants = await admin.query(
        `SELECT 1 FROM information_schema.role_table_grants WHERE table_schema = $1 AND grantee IN ('anon','authenticated')`,
        [schema],
      );
      expect(grants.rows).toEqual([]);
      const usage = await admin.query(`SELECT has_schema_privilege('anon', $1, 'USAGE') AS u`, [schema]);
      expect(usage.rows[0].u).toBe(false);
    } finally {
      await dropSchema(url, schema);
      await admin.query(`DROP ROLE IF EXISTS anon`).catch(() => undefined);
      await admin.query(`DROP ROLE IF EXISTS authenticated`).catch(() => undefined);
      await admin.end();
    }
  });
});
