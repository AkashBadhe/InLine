import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

/**
 * Tenancy architecture rules (design 4): services touch the database only through
 * TenantScopedRepository. Raw access is confined to an allow-list of files.
 */
const SRC = join(__dirname, '..', '..');

const FORBIDDEN = [/InjectRepository\(/, /getRepository\(/, /\.(query|createQueryRunner)\(/];

export function isAllowed(rel: string): boolean {
  const p = rel.replace(/\\/g, '/');
  return (
    /\.sql\.ts$/.test(p) ||
    /\.repository\.ts$/.test(p) ||
    /\.resolver\.ts$/.test(p) ||
    p === 'jobs/postgres-job-queue.ts' ||
    p === 'jobs/maintenance.sql.ts' ||
    p.startsWith('database/') ||
    p.startsWith('common/tenancy/') ||
    p === 'common/filters/http-exception.filter.ts'
  );
}

export function violations(files: Array<{ rel: string; text: string }>): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (isAllowed(f.rel)) continue;
    for (const re of FORBIDDEN) if (re.test(f.text)) out.push(`${f.rel}: ${re}`);
  }
  return out;
}

const BUSINESS_TABLES = [
  'notification_setting', 'branch', 'app_user', 'refresh_token', 'queue', 'service', 'resource',
  'queue_ticket_counter', 'queue_entry', 'push_subscription', 'notification',
];

/** Statement strings in *.sql.ts / *.repository.ts must carry tenant_id (waivers: maintenance.sql.ts, database/**). */
export function sqlWithoutTenant(rel: string, text: string): string[] {
  const p = rel.replace(/\\/g, '/');
  if (!(/\.sql\.ts$/.test(p) || /\.repository\.ts$/.test(p))) return [];
  if (p === 'jobs/maintenance.sql.ts' || p.startsWith('database/') || p.startsWith('common/tenancy/')) return [];
  const bad: string[] = [];
  const literals = text.match(/`[^`]*`|'[^'\n]*'|"[^"\n]*"/g) ?? [];
  const tableRe = new RegExp(`\\b(FROM|UPDATE|INTO)\\s+(${BUSINESS_TABLES.join('|')})\\b`, 'i');
  for (const lit of literals) {
    if (tableRe.test(lit) && !/tenant_id/i.test(lit)) bad.push(`${p}: ${lit.slice(0, 60).replace(/\s+/g, ' ')}`);
  }
  return bad;
}

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, acc);
    else if (name.endsWith('.ts') && !name.endsWith('.spec.ts') && !name.endsWith('.int-spec.ts') && !name.endsWith('.d.ts')) acc.push(full);
  }
  return acc;
}

describe('tenancy architecture', () => {
  const files = walk(SRC).map((f) => ({ rel: relative(SRC, f), text: readFileSync(f, 'utf8') }));

  it('finds source files', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it('raw repository / query access exists only in the allow-listed files', () => {
    expect(violations(files)).toEqual([]);
  });

  it('SQL statements in *.sql.ts and *.repository.ts carry tenant_id', () => {
    expect(files.flatMap((f) => sqlWithoutTenant(f.rel, f.text))).toEqual([]);
  });

  it('a fixture with manager.query( outside the allow-list is rejected', () => {
    const fixture = [{ rel: 'entries/bad.service.ts', text: 'await manager.query("SELECT 1");' }];
    expect(violations(fixture)).toHaveLength(1);
    expect(violations([{ rel: 'x/ok.repository.ts', text: 'ds.query("SELECT 1")' }])).toEqual([]);
    expect(violations([{ rel: 'x/y.service.ts', text: '@InjectRepository(User) r' }])).toHaveLength(1);
    expect(sqlWithoutTenant('x/y.sql.ts', 'q("SELECT * FROM queue_entry WHERE id = 1")')).toHaveLength(1);
    expect(sqlWithoutTenant('x/y.sql.ts', 'q("SELECT * FROM queue_entry WHERE tenant_id = $1")')).toEqual([]);
  });
});
