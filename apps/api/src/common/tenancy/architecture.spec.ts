import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

/**
 * Tenancy architecture rules (design 4): services touch the database only through
 * TenantScopedRepository. Raw access (repositories, native collections, transactions'
 * raw handles) is confined to an allow-list of files.
 */
const SRC = join(__dirname, '..', '..');

const FORBIDDEN = [/InjectRepository\(/, /getRepository\(/, /\.collection\(\s*['"`]/, /\.aggregate\(/];

export function isAllowed(rel: string): boolean {
  const p = rel.replace(/\\/g, '/');
  return (
    /\.queries\.ts$/.test(p) ||
    /\.repository\.ts$/.test(p) ||
    /\.resolver\.ts$/.test(p) ||
    p === 'jobs/mongo-job-queue.ts' ||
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

const BUSINESS_COLLECTIONS = [
  'notification_setting', 'branch', 'app_user', 'refresh_token', 'queue', 'service', 'resource',
  'queue_ticket_counter', 'queue_entry', 'push_subscription', 'notification',
];

/**
 * Files with native access to business collections must filter by tenantId
 * (waivers: cross-tenant maintenance.queries.ts, database/**, common/tenancy/**).
 */
export function collectionAccessWithoutTenant(rel: string, text: string): string[] {
  const p = rel.replace(/\\/g, '/');
  if (!(/\.queries\.ts$/.test(p) || /\.repository\.ts$/.test(p))) return [];
  if (p === 'jobs/maintenance.queries.ts' || p.startsWith('database/') || p.startsWith('common/tenancy/')) return [];
  const re = new RegExp(`\\.collection\\(\\s*['"\`](${BUSINESS_COLLECTIONS.join('|')})['"\`]`, 'g');
  if (re.test(text) && !/\btenantId\b/.test(text)) return [`${p}: native collection access without tenantId`];
  return [];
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

  it('raw repository / collection access exists only in the allow-listed files', () => {
    expect(violations(files)).toEqual([]);
  });

  it('native collection access in *.queries.ts and *.repository.ts filters by tenantId', () => {
    expect(files.flatMap((f) => collectionAccessWithoutTenant(f.rel, f.text))).toEqual([]);
  });

  it('fixtures: raw access outside the allow-list is rejected', () => {
    expect(violations([{ rel: 'entries/bad.service.ts', text: "await db.collection('queue_entry').find({})" }])).toHaveLength(1);
    expect(violations([{ rel: 'x/ok.repository.ts', text: "ds.collection('queue_entry')" }])).toEqual([]);
    expect(violations([{ rel: 'x/y.service.ts', text: '@InjectRepository(User) r' }])).toHaveLength(1);
    expect(collectionAccessWithoutTenant('x/y.queries.ts', "ds.collection('queue_entry').find({ id })")).toHaveLength(1);
    expect(collectionAccessWithoutTenant('x/y.queries.ts', "ds.collection('queue_entry').find({ tenantId, id })")).toEqual([]);
  });
});
