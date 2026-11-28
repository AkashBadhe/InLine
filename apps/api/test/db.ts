import { randomBytes } from 'crypto';
import { MongoClient } from 'mongodb';
import { DataSource } from '../src/database/odm';
import { ensureIndexes } from '../src/database/indexes';

export interface TestDb {
  dbName: string;
  uri: string;
  ds: DataSource;
  drop(): Promise<void>;
}

/** Only local MongoDB is allowed for tests (never Atlas or another remote host). */
export function assertLocalMongo(uri: string): void {
  const remote = uri.startsWith('mongodb+srv://') || !/@?(localhost|127\.0\.0\.1|\[::1\]|mongo)(:\d+)?[/?,]/.test(uri + '/');
  if (remote && process.env.ALLOW_REMOTE_DB_WRITES !== 'true') {
    throw new Error('Integration tests refuse to write to a remote MongoDB. Use a local one (docker compose up -d mongo).');
  }
}

export function testUri(): string {
  const uri = process.env.TEST_MONGODB_URI;
  if (!uri) throw new Error('TEST_MONGODB_URI is not set');
  assertLocalMongo(uri);
  return uri;
}

export function newDbName(): string {
  return `inline_test_${randomBytes(4).toString('hex')}`;
}

/** Fresh database in TEST_MONGODB_URI with all indexes created. */
export async function createTestDb(): Promise<TestDb> {
  const uri = testUri();
  const dbName = newDbName();
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  const ds = new DataSource(client, client.db(dbName));
  try {
    await ensureIndexes(ds.db);
  } catch (err) {
    await ds.db.dropDatabase().catch(() => undefined);
    await client.close().catch(() => undefined);
    throw err;
  }
  return {
    dbName,
    uri,
    ds,
    drop: async () => {
      await ds.db.dropDatabase().catch(() => undefined);
      await client.close().catch(() => undefined);
    },
  };
}
