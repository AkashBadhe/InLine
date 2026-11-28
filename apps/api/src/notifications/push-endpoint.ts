import { isIP } from 'net';

/**
 * SSRF guard for push endpoints (the server POSTs to them). https only, no credentials,
 * default port, no IP literals, hostname must match the allow-list.
 * `*.example.com` matches one or more extra labels, never the bare domain.
 */
export function isAllowedPushEndpoint(endpoint: string, allowlist: string[]): boolean {
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return false;
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password) return false;
  if (u.port && u.port !== '443') return false;
  const host = u.hostname.toLowerCase();
  if (host.startsWith('[') || isIP(host)) return false;
  return allowlist.some((rawRule) => {
    const rule = rawRule.trim().toLowerCase();
    if (!rule) return false;
    if (rule.startsWith('*.')) {
      const suffix = rule.slice(1); // ".notify.windows.com"
      return host.length > suffix.length && host.endsWith(suffix);
    }
    return host === rule;
  });
}
