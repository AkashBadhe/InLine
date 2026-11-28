/**
 * Secret-safe description of a database URL. Every log or error path that needs
 * to mention the database uses this and never the URL, user or password.
 */
export interface DbDescription {
  hostClass: 'supabase' | 'local' | 'remote' | 'invalid';
  port: number | null;
}

export function describeDb(url: string | undefined): DbDescription {
  if (!url) return { hostClass: 'invalid', port: null };
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    const port = u.port ? parseInt(u.port, 10) : 5432;
    if (/(^|\.)supabase\.(co|com)$/.test(host)) return { hostClass: 'supabase', port };
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' || host === 'postgres') {
      return { hostClass: 'local', port };
    }
    return { hostClass: 'remote', port };
  } catch {
    return { hostClass: 'invalid', port: null };
  }
}

export function isSupabaseHost(url: string | undefined): boolean {
  return describeDb(url).hostClass === 'supabase';
}

/** Schema identifiers are interpolated into SQL (quoted), so they are validated strictly. */
export const SCHEMA_REGEX = /^[a-z_][a-z0-9_]{0,40}$/;

export function assertSchemaName(name: string): string {
  if (!SCHEMA_REGEX.test(name)) {
    throw new Error('DATABASE_SCHEMA must match ^[a-z_][a-z0-9_]{0,40}$');
  }
  return name;
}

/** Refuses writes (migrate, seed, tests) against Supabase unless explicitly allowed. */
export function assertWriteAllowed(url: string | undefined, what: string): void {
  if (isSupabaseHost(url) && process.env.ALLOW_REMOTE_DB_WRITES !== 'true') {
    throw new Error(
      `${what} refused: the target database is a Supabase host. ` +
        'Set ALLOW_REMOTE_DB_WRITES=true only if you really intend to write to it.',
    );
  }
}
