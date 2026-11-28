export const SLUG_REGEX = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const RESERVED_SLUGS = new Set([
  'api',
  'socket.io',
  'q',
  't',
  'dashboard',
  'login',
  'register',
  'assets',
  'health',
  'admin',
  'public',
  'ngsw',
  'manifest',
  'static',
]);

/** lowercase, ASCII letters/digits/hyphens only, 3..80 chars (padded with `-biz` if shorter). */
export function slugify(input: string): string {
  let s = (input ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
  if (s.length < 3) s = `${s}${s ? '-' : ''}biz`;
  return s;
}

export function isValidSlug(slug: string): boolean {
  return typeof slug === 'string' && slug.length >= 3 && slug.length <= 80 && SLUG_REGEX.test(slug);
}

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug);
}

/** `base`, `base-2`, `base-3` ... `base-20` (base trimmed so the result stays within 80 chars). */
export function slugCandidate(base: string, attempt: number): string {
  if (attempt <= 1) return base;
  const suffix = `-${attempt}`;
  return `${base.slice(0, 80 - suffix.length).replace(/-+$/g, '')}${suffix}`;
}

/** Default ticket prefix: first A-Z letter of the NFKD-normalised name, else `Q`. */
export function defaultTicketPrefix(name: string): string {
  const letters = (name ?? '').normalize('NFKD').replace(/[^A-Za-z]/g, '');
  return letters ? letters[0].toUpperCase() : 'Q';
}
