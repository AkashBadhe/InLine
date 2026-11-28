import { MongoClient } from 'mongodb';
import { assertLocalMongo } from './db';

/** Fails fast with a clear message when TEST_MONGODB_URI is missing, remote or unreachable. */
export default async function globalSetup(): Promise<void> {
  const uri = process.env.TEST_MONGODB_URI;
  if (!uri) {
    throw new Error(
      'TEST_MONGODB_URI is not set. Start local MongoDB (docker compose up -d mongo) and set ' +
        'TEST_MONGODB_URI=mongodb://localhost:27017/?replicaSet=rs0&directConnection=true',
    );
  }
  assertLocalMongo(uri);
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const hello = await client.db('admin').command({ hello: 1 });
    if (!hello.setName) throw new Error('not a replica set');
  } catch (e: any) {
    throw new Error(
      `TEST_MONGODB_URI is unreachable or not a replica set (${e?.message === 'not a replica set' ? 'transactions need a replica set' : 'connection failed'}).`,
    );
  } finally {
    await client.close().catch(() => undefined);
  }
}
