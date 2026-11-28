import 'reflect-metadata';
import * as dotenv from 'dotenv';
import { DataSource } from 'typeorm';
import { buildTypeOrmOptions, dbSettingsFromEnv } from './typeorm.config';
import { assertSchemaName, assertWriteAllowed, describeDb } from '../config/db-describe';

/** Creates the schema (quoted, validated) before TypeORM creates its migrations table in it. */
export async function ensureSchema(ds: DataSource, schema: string): Promise<void> {
  assertSchemaName(schema);
  await ds.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
}

export async function runMigrationsUp(ds: DataSource): Promise<string[]> {
  const done = await ds.runMigrations({ transaction: 'each' });
  return done.map((m) => m.name);
}

async function main(): Promise<void> {
  dotenv.config({ path: ['.env', '../../.env'] });
  const direction = process.argv[2];
  if (direction !== 'up' && direction !== 'down') {
    throw new Error('Usage: migrate.ts up|down');
  }
  const settings = dbSettingsFromEnv();
  assertWriteAllowed(settings.url, 'Migration');
  const d = describeDb(settings.url);
  console.log(`Migrating (${direction}) database host-class=${d.hostClass} port=${d.port} schema=${settings.schema}`);

  const ds = new DataSource(buildTypeOrmOptions(settings));
  await ds.initialize();
  try {
    await ensureSchema(ds, settings.schema);
    if (direction === 'up') {
      const names = await runMigrationsUp(ds);
      console.log(names.length ? `Applied: ${names.join(', ')}` : 'No pending migrations');
    } else {
      await ds.undoLastMigration({ transaction: 'each' });
      console.log('Reverted last migration');
    }
  } finally {
    await ds.destroy();
  }
}

if (require.main === module) {
  main().then(
    () => process.exit(0),
    (err) => {
      console.error('Migration failed:', err instanceof Error ? err.message : 'unknown error');
      process.exit(1);
    },
  );
}
