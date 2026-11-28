const E164 = /^\+[1-9]\d{6,14}$/;

/**
 * Light E.164 normalisation (no libphonenumber, design D-A3).
 * Returns null when the input cannot be normalised to a valid number.
 */
export function normalizePhone(input: string, defaultCountryCode = '+91'): string | null {
  if (typeof input !== 'string') return null;
  let s = input.trim().replace(/[\s\-.()]/g, '');
  if (!s) return null;
  const cc = defaultCountryCode.startsWith('+') ? defaultCountryCode : `+${defaultCountryCode}`;
  if (s.startsWith('00')) {
    s = `+${s.slice(2)}`;
  } else if (s.startsWith('+')) {
    // keep
  } else if (s.startsWith('0')) {
    s = `${cc}${s.slice(1)}`;
  } else {
    s = `${cc}${s}`;
  }
  return E164.test(s) ? s : null;
}

export function isE164(s: string): boolean {
  return E164.test(s);
}
