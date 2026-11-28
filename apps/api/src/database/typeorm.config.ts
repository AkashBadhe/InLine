import { readFileSync } from 'fs';
import { join } from 'path';
import { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import { SnakeNamingStrategy } from 'typeorm-naming-strategies';
import { assertSchemaName } from '../config/db-describe';

/** glob patterns need forward slashes, also on Windows */
const globPath = (p: string): string => p.replace(/\\/g, '/');

export interface DbSettings {
  url: string;
  schema: string;
  ssl: boolean;
  sslCa?: string;
  poolMax: number;
  logging: boolean;
}

export function dbSettingsFromEnv(env: NodeJS.ProcessEnv = process.env): DbSettings {
  return {
    url: env.DATABASE_URL as string,
    schema: env.DATABASE_SCHEMA || 'inline',
    ssl: env.DATABASE_SSL === 'true',
    sslCa: env.DATABASE_SSL_CA || undefined,
    poolMax: parseInt(env.DATABASE_POOL_MAX || '5', 10) || 5,
    logging: env.DB_LOGGING === 'true',
  };
}

/**
 * The single TypeORM configuration function used by the app, data-source.ts, migrate,
 * seed and tests. Every connection gets search_path = <schema>, so hand-written
 * migration SQL uses unqualified names and runs unchanged in `inline` and test schemas.
 */
export function buildTypeOrmOptions(s: DbSettings): PostgresConnectionOptions {
  const schema = assertSchemaName(s.schema);
  let ssl: PostgresConnectionOptions['ssl'] = false;
  if (s.ssl) {
    ssl = s.sslCa ? { ca: readFileSync(s.sslCa, 'utf8'), rejectUnauthorized: true } : { rejectUnauthorized: false };
  }
  return {
    type: 'postgres',
    url: s.url,
    schema,
    ssl,
    namingStrategy: new SnakeNamingStrategy(),
    entities: [globPath(join(__dirname, '..', '**', '*.entity.{ts,js}'))],
    migrations: [globPath(join(__dirname, 'migrations', '*.{ts,js}'))],
    migrationsTableName: 'migrations',
    synchronize: false,
    migrationsRun: false,
    logging: s.logging ? ['error', 'warn', 'migration'] : ['error'],
    uuidExtension: 'pgcrypto',
    installExtensions: false,
    extra: {
      max: s.poolMax,
      options: `-c search_path=${schema}`,
    },
  };
}
