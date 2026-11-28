export const EXAMPLE_JWT_SECRET = 'your-super-secret-jwt-key-change-this-in-production';
export const EXAMPLE_JWT_REFRESH_SECRET = 'your-super-secret-refresh-key-change-this-in-production';
export const EXAMPLE_ENTRY_KEY = 'ZGV2LW9ubHktZW5jcnlwdGlvbi1rZXktMzJieXRlcyE=';

type Env = Record<string, any>;

/**
 * Fails fast at boot. Error messages never contain the MONGODB_URI, user or password.
 */
export function validateEnv(config: Env): Env {
  const errors: string[] = [];
  const isProd = config.NODE_ENV === 'production';

  const uri: string | undefined = config.MONGODB_URI;
  if (!uri) {
    errors.push('MONGODB_URI is required');
  } else if (!/^mongodb(\+srv)?:\/\//.test(uri)) {
    errors.push('MONGODB_URI must start with mongodb:// or mongodb+srv://');
  }

  if (config.MONGODB_DB_NAME && !/^[A-Za-z0-9_-]{1,38}$/.test(config.MONGODB_DB_NAME)) {
    errors.push('MONGODB_DB_NAME may only contain letters, digits, _ and - (max 38)');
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
