import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { I18nService } from './i18n.service';

const dir = join(__dirname, 'locales');
const load = (f: string): Record<string, string> => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const params = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join(',');

describe('API i18n key parity', () => {
  it('every locale has exactly the keys and {{params}} of en.json', () => {
    expect(existsSync(join(dir, 'en.json'))).toBe(true);
    const en = load('en.json');
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'en.json')) {
      const other = load(f);
      expect(Object.keys(other).sort()).toEqual(Object.keys(en).sort());
      for (const k of Object.keys(en)) expect(params(other[k])).toBe(params(en[k]));
    }
  });

  it('renders params and falls back to the key', () => {
    const svc = new I18nService({ get: () => 'en' } as any);
    expect(svc.t('en', 'notify.ready.body', { code: 'A-001', queue: 'Dine-in', place: 'T4' })).toContain('T4');
    expect(svc.t('xx', 'notify.ready.title')).toBe("It's your turn");
    expect(svc.t('en', 'missing.key')).toBe('missing.key');
  });
});
