import { EXAMPLE_ENTRY_KEY, EXAMPLE_JWT_REFRESH_SECRET, EXAMPLE_JWT_SECRET, validateEnv } from './env.validation';
import { assertWriteAllowed, describeDb } from './db-describe';

const base = () => ({
  DATABASE_URL: 'postgresql://user:s3cr3tpass@localhost:5432/inline',
  JWT_SECRET: 'a'.repeat(40),
  JWT_REFRESH_SECRET: 'b'.repeat(40),
  PUBLIC_WEB_URL: 'http://localhost:4200',
  ENTRY_TOKEN_ENC_KEY: Buffer.alloc(32, 1).toString('base64'),
});

describe('validateEnv', () => {
  it('accepts a valid environment', () => {
    expect(() => validateEnv(base())).not.toThrow();
  });

  it('does not require any GOOGLE_* variables', () => {
    const env: Record<string, string> = { ...base() } as any;
    ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_CALLBACK_URL'].forEach((k) => expect(env[k]).toBeUndefined());
    expect(() => validateEnv(env)).not.toThrow();
  });

  it('refuses port 6543 without printing the URL, user or password', () => {
    const env = { ...base(), DATABASE_URL: 'postgresql://postgres:s3cr3tpass@db.abcd.supabase.co:6543/postgres' };
    let message = '';
    try {
      validateEnv(env);
    } catch (e: any) {
      message = e.message;
    }
    expect(message).toContain('6543');
    expect(message).not.toContain('s3cr3tpass');
    expect(message).not.toContain('postgres:');
    expect(message).not.toContain('supabase.co');
  });

  it('reports every missing required variable', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL[\s\S]*JWT_SECRET[\s\S]*JWT_REFRESH_SECRET[\s\S]*ENTRY_TOKEN_ENC_KEY/);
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

  it('validates the schema identifier', () => {
    expect(() => validateEnv({ ...base(), DATABASE_SCHEMA: 'bad-schema; drop' })).toThrow(/DATABASE_SCHEMA/);
    expect(() => validateEnv({ ...base(), DATABASE_SCHEMA: 'inline' })).not.toThrow();
  });
});

describe('db-describe', () => {
  it('classifies hosts without exposing secrets', () => {
    expect(describeDb('postgresql://u:p@db.x.supabase.co:5432/postgres')).toEqual({ hostClass: 'supabase', port: 5432 });
    expect(describeDb('postgresql://u:p@localhost:54329/db')).toEqual({ hostClass: 'local', port: 54329 });
    expect(describeDb('nonsense')).toEqual({ hostClass: 'invalid', port: null });
  });

  it('refuses writes to Supabase unless explicitly allowed', () => {
    const url = 'postgresql://u:p@db.x.supabase.co:5432/postgres';
    delete process.env.ALLOW_REMOTE_DB_WRITES;
    expect(() => assertWriteAllowed(url, 'Migration')).toThrow(/Supabase/);
    expect(() => assertWriteAllowed('postgresql://u:p@localhost:5432/x', 'Migration')).not.toThrow();
    try {
      assertWriteAllowed(url, 'Migration');
    } catch (e: any) {
      expect(e.message).not.toContain('db.x.supabase.co');
    }
  });
});
