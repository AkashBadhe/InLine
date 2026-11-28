import { EXAMPLE_ENTRY_KEY, EXAMPLE_JWT_REFRESH_SECRET, EXAMPLE_JWT_SECRET, validateEnv } from './env.validation';

const base = () => ({
  MONGODB_URI: 'mongodb+srv://user:s3cr3tpass@cluster0.abcd.mongodb.net/?retryWrites=true',
  JWT_SECRET: 'a'.repeat(40),
  JWT_REFRESH_SECRET: 'b'.repeat(40),
  PUBLIC_WEB_URL: 'http://localhost:4200',
  ENTRY_TOKEN_ENC_KEY: Buffer.alloc(32, 1).toString('base64'),
});

describe('validateEnv', () => {
  it('accepts a valid environment', () => {
    expect(() => validateEnv(base())).not.toThrow();
  });

  it('accepts a local mongodb:// URI', () => {
    expect(() => validateEnv({ ...base(), MONGODB_URI: 'mongodb://localhost:27017/?replicaSet=rs0' })).not.toThrow();
  });

  it('does not require any GOOGLE_* variables', () => {
    const env: Record<string, string> = { ...base() } as any;
    ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_CALLBACK_URL'].forEach((k) => expect(env[k]).toBeUndefined());
    expect(() => validateEnv(env)).not.toThrow();
  });

  it('rejects a non-MongoDB URI without printing it', () => {
    let message = '';
    try {
      validateEnv({ ...base(), MONGODB_URI: 'postgresql://postgres:s3cr3tpass@db.abcd.supabase.co:5432/postgres' });
    } catch (e: any) {
      message = e.message;
    }
    expect(message).toContain('MONGODB_URI');
    expect(message).not.toContain('s3cr3tpass');
    expect(message).not.toContain('supabase.co');
  });

  it('reports every missing required variable', () => {
    expect(() => validateEnv({})).toThrow(/MONGODB_URI[\s\S]*JWT_SECRET[\s\S]*JWT_REFRESH_SECRET[\s\S]*ENTRY_TOKEN_ENC_KEY/);
  });

  it('checks the encryption key length', () => {
    expect(() => validateEnv({ ...base(), ENTRY_TOKEN_ENC_KEY: Buffer.alloc(16).toString('base64') })).toThrow(/32 bytes/);
  });

  it('in production rejects example secrets, short secrets and equal secrets', () => {
    const prod = { ...base(), NODE_ENV: 'production' };
    expect(() => validateEnv({ ...prod, JWT_SECRET: EXAMPLE_JWT_SECRET })).toThrow(/JWT_SECRET/);
    expect(() => validateEnv({ ...prod, JWT_REFRESH_SECRET: EXAMPLE_JWT_REFRESH_SECRET })).toThrow(/JWT_REFRESH_SECRET/);
    expect(() => validateEnv({ ...prod, ENTRY_TOKEN_ENC_KEY: EXAMPLE_ENTRY_KEY })).toThrow(/ENTRY_TOKEN_ENC_KEY/);
    expect(() => validateEnv({ ...prod, JWT_SECRET: 'short' })).toThrow(/at least 32/);
    expect(() => validateEnv({ ...prod, JWT_REFRESH_SECRET: prod.JWT_SECRET })).toThrow(/differ/);
    expect(() => validateEnv(prod)).not.toThrow();
  });

  it('validates the database name', () => {
    expect(() => validateEnv({ ...base(), MONGODB_DB_NAME: 'bad name; drop' })).toThrow(/MONGODB_DB_NAME/);
    expect(() => validateEnv({ ...base(), MONGODB_DB_NAME: 'inline' })).not.toThrow();
  });
});
