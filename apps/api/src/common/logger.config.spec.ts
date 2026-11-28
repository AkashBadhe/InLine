import { reqSerializer, resSerializer } from './logger.config';

describe('pino serializers', () => {
  const token = 'Zx9_-'.repeat(8) + 'abc'; // 43 chars
  it('keeps entry tokens out of the logged request', () => {
    expect(token).toHaveLength(43);
    for (const url of [`/api/public/entries/${token}/status?x=1`, `/t/${token}`, `/api/public/entries/${token}`]) {
      const out = JSON.stringify(reqSerializer({ id: 1, method: 'GET', url, headers: { cookie: 'a=b' } }));
      expect(out).not.toContain(token);
      expect(out).not.toContain('cookie');
    }
  });
  it('res keeps only the status code', () => {
    expect(resSerializer({ statusCode: 200, headers: { 'set-cookie': 'x' } })).toEqual({ statusCode: 200 });
  });
});
