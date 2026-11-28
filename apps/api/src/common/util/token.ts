import { createHash, randomBytes } from 'crypto';

/** 256-bit entry token, base64url (43 chars). */
export function generateEntryToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export const ENTRY_TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/;

export function isValidEntryToken(token: string): boolean {
  return typeof token === 'string' && ENTRY_TOKEN_REGEX.test(token);
}
