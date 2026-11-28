import { describeDb, SCHEMA_REGEX } from './db-describe';

export const EXAMPLE_JWT_SECRET = 'your-super-secret-jwt-key-change-this-in-production';
export const EXAMPLE_JWT_REFRESH_SECRET = 'your-super-secret-refresh-key-change-this-in-production';
export const EXAMPLE_ENTRY_KEY = 'ZGV2LW9ubHktZW5jcnlwdGlvbi1rZXktMzJieXRlcyE=';

type Env = Record<string, any>;

/**
 * Fails fast at boot. Error messages never contain the DATABASE_URL, user or password.
 */
export function validateEnv(config: Env): Env {
  const errors: string[] = [];
  const isProd = config.NODE_ENV === 'production';

  const dbUrl: string | undefined = config.DATABASE_URL;
  if (!dbUrl) {
    errors.push('DATABASE_URL is required');
  } else {
    const d = describeDb(dbUrl);
    if (d.hostClass === 'invalid') {
      errors.push('DATABASE_URL is not a valid URL');
    } else if (d.port === 6543) {
      errors.push(
        'DATABASE_URL uses port 6543 (transaction pooler). Use the direct connection or the session pooler on port 5432',
      );
    }
  }

  if (config.DATABASE_SCHEMA && !SCHEMA_REGEX.test(config.DATABASE_SCHEMA)) {
    errors.push('DATABASE_SCHEMA must match ^[a-z_][a-z0-9_]{0,40}$');
  }

  if (!config.JWT_SECRET) errors.push('JWT_SECRET is required');
  if (!config.JWT_REFRESH_SECRET) errors.push('JWT_REFRESH_SECRET is required');
  if (!config.PUBLIC_WEB_URL && !(config.CLIENT_URL && !isProd)) {
    errors.push('PUBLIC_WEB_URL is required');
  }

  if (!config.ENTRY_TOKEN_ENC_KEY) {
    errors.push('ENTRY_TOKEN_ENC_KEY is required');
  } else if (Buffer.from(String(config.ENTRY_TOKEN_ENC_KEY), 'base64').length !== 32) {
    errors.push('ENTRY_TOKEN_ENC_KEY must be base64 of exactly 32 bytes');
  }

  if (isProd) {
    if (config.JWT_SECRET === EXAMPLE_JWT_SECRET || config.JWT_SECRET === 'your-secret-key-change-in-production') {
      errors.push('JWT_SECRET must not be the example default in production');
    }
    if (config.JWT_REFRESH_SECRET === EXAMPLE_JWT_REFRESH_SECRET) {
      errors.push('JWT_REFRESH_SECRET must not be the example default in production');
    }
    if (config.ENTRY_TOKEN_ENC_KEY === EXAMPLE_ENTRY_KEY) {
      errors.push('ENTRY_TOKEN_ENC_KEY must not be the example default in production');
    }
    if (String(config.JWT_SECRET ?? '').length < 32) errors.push('JWT_SECRET must be at least 32 characters in production');
    if (String(config.JWT_REFRESH_SECRET ?? '').length < 32) {
      errors.push('JWT_REFRESH_SECRET must be at least 32 characters in production');
    }
    if (config.JWT_SECRET && config.JWT_SECRET === config.JWT_REFRESH_SECRET) {
      errors.push('JWT_SECRET and JWT_REFRESH_SECRET must differ');
    }
  }

  if (errors.length) {
    throw new Error(`Invalid environment configuration:\n - ${errors.join('\n - ')}`);
  }
  return config;
}
