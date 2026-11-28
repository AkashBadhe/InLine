import { Client } from 'pg';
import { assertWriteAllowed, describeDb } from '../src/config/db-describe';

/** Fails fast with a clear message when TEST_DATABASE_URL is missing, remote or unreachable. */
export default async function globalSetup(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error(
      'TEST_DATABASE_URL is not set. Start local Postgres (docker compose up -d postgres, or pnpm db:dev-pg) and set it in your shell.',
    );
  }
  assertWriteAllowed(url, 'Integration tests');
  const client = new Client({ connectionString: url });
  try {
    await client.connect();
    await client.query('SELECT 1');
  } catch {
    const d = describeDb(url);
    throw new Error(`TEST_DATABASE_URL is unreachable (host-class=${d.hostClass}, port=${d.port}).`);
  } finally {
    await client.end().catch(() => undefined);
  }
}
