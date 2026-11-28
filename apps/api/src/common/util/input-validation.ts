import { badRequest, ErrorCodes } from '../error-codes';
import { isStrongPassword, isValidTimezone } from './validators';

export function assertPassword(pw: string): void {
  if (!isStrongPassword(pw)) {
    throw badRequest(
      ErrorCodes.PASSWORD_WEAK,
      'Password needs at least 10 characters (max 72 bytes), with a letter and a digit',
    );
  }
}

export function assertTimezone(tz: string): void {
  if (!isValidTimezone(tz)) throw badRequest(ErrorCodes.TIMEZONE_INVALID, 'Unknown timezone');
}

export function assertLocale(locale: string, supported: string[]): void {
  if (!supported.includes(locale)) throw badRequest(ErrorCodes.LOCALE_UNSUPPORTED, 'Locale is not supported');
}
