import { randomBytes } from 'crypto';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { assertWriteAllowed } from '../src/config/db-describe';
import { ensureSchema } from '../src/database/migrate';
import { buildTypeOrmOptions } from '../src/database/typeorm.config';

export interface TestDb {
  schema: string;
  url: string;
  ds: DataSource;
  drop(): Promise<void>;
}

export function testUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set');
  assertWriteAllowed(url, 'Integration tests'); // refuses *.supabase.co / *.supabase.com
  return url;
}

export function newSchemaName(): string {
  return `inline_test_${randomBytes(4).toString('hex')}`;
}

export function options(url: string, schema: string) {
  return buildTypeOrmOptions({ url, schema, ssl: false, poolMax: 5, logging: false });
}

/** Drops a schema (CASCADE) using a throwaway connection, also used on failure paths. */
export async function dropSchema(url: string, schema: string): Promise<void> {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    await c.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  } finally {
    await c.end();
  }
}

/** Fresh schema in TEST_DATABASE_URL with all migrations applied. */
export async function createTestDb(): Promise<TestDb> {
  const url = testUrl();
  const schema = newSchemaName();
  const ds = new DataSource(options(url, schema));
  await ds.initialize();
  try {
    await ensureSchema(ds, schema);
    await ds.runMigrations({ transaction: 'each' });
  } catch (err) {
    await ds.destroy().catch(() => undefined);
    await dropSchema(url, schema).catch(() => undefined);
    throw err;
  }
  return {
    schema,
    url,
    ds,
    drop: async () => {
      await ds.destroy().catch(() => undefined);
      await dropSchema(url, schema);
    },
  };
}
