/**
 * Removes entry tokens and query strings from URLs before they are logged or stored.
 * Covers `/t/<x>` and `/public/entries/<x>` (also behind the `/api` prefix).
 */
export function scrubUrl(url: string | undefined | null): string {
  if (!url) return '';
  const path = url.split('?')[0];
  return path
    .replace(/(\/public\/entries\/)[^/]+/g, '$1:token')
    .replace(/(\/t\/)[^/]+/g, '$1:token');
}
