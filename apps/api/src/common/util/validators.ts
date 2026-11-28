let tzSet: Set<string> | null = null;

export function isValidTimezone(tz: string): boolean {
  if (typeof tz !== 'string' || !tz) return false;
  if (!tzSet) {
    tzSet = new Set<string>((Intl as any).supportedValuesOf('timeZone'));
    tzSet.add('UTC');
  }
  if (tzSet.has(tz)) return true;
  // supportedValuesOf lists canonical names only (e.g. Asia/Calcutta); accept IANA aliases
  // such as Asia/Kolkata when the runtime resolves them.
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+)+$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** min 10 chars, max 72 bytes (bcrypt), at least one letter and one digit. */
export function isStrongPassword(pw: string): boolean {
  if (typeof pw !== 'string') return false;
  if (pw.length < 10) return false;
  if (Buffer.byteLength(pw, 'utf8') > 72) return false;
  return /[A-Za-z]/.test(pw) && /\d/.test(pw);
}
