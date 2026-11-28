import { HttpException, HttpStatus } from '@nestjs/common';

/** Machine-readable error codes (the web maps them to translation keys). */
export const ErrorCodes = {
  VALIDATION: 'VALIDATION',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  INTERNAL: 'INTERNAL',
  RETRY: 'RETRY',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  ACCOUNT_DISABLED: 'ACCOUNT_DISABLED',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  INVALID_REFRESH: 'INVALID_REFRESH',
  SLUG_TAKEN: 'SLUG_TAKEN',
  SLUG_RESERVED: 'SLUG_RESERVED',
  PASSWORD_WEAK: 'PASSWORD_WEAK',
  TIMEZONE_INVALID: 'TIMEZONE_INVALID',
  LOCALE_UNSUPPORTED: 'LOCALE_UNSUPPORTED',
  LAST_OWNER: 'LAST_OWNER',
  FORBIDDEN_ROLE_CHANGE: 'FORBIDDEN',
  HAS_QUEUES: 'HAS_QUEUES',
  HAS_ENTRIES: 'HAS_ENTRIES',
  HAS_REFERENCES: 'HAS_REFERENCES',
  PREFIX_TAKEN: 'PREFIX_TAKEN',
  NAME_TAKEN: 'NAME_TAKEN',
  LIMIT_REACHED: 'LIMIT_REACHED',
  STRATEGY_UNKNOWN: 'STRATEGY_UNKNOWN',
  PHONE_REQUIRED: 'PHONE_REQUIRED',
  PHONE_INVALID: 'PHONE_INVALID',
  SERVICE_REQUIRED: 'SERVICE_REQUIRED',
  QUEUE_CLOSED: 'QUEUE_CLOSED',
  QUEUE_FULL: 'QUEUE_FULL',
  QUEUE_EMPTY: 'QUEUE_EMPTY',
  ALREADY_JOINED: 'ALREADY_JOINED',
  TICKET_CONFLICT: 'TICKET_CONFLICT',
  ILLEGAL_TRANSITION: 'ILLEGAL_TRANSITION',
  RESOURCE_BUSY: 'RESOURCE_BUSY',
  ENTRY_IN_SERVICE: 'ENTRY_IN_SERVICE',
  PUSH_DISABLED: 'PUSH_DISABLED',
  PUSH_ENDPOINT_INVALID: 'PUSH_ENDPOINT_INVALID',
  CHANNEL_UNKNOWN: 'CHANNEL_UNKNOWN',
  RANGE_TOO_LARGE: 'RANGE_TOO_LARGE',
  QR_FAILED: 'QR_FAILED',
  GOOGLE_NOT_CONFIGURED: 'GOOGLE_NOT_CONFIGURED',
} as const;
export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

/** HttpException carrying a machine-readable `code` plus optional extra data. */
export class CodedException extends HttpException {
  constructor(
    status: HttpStatus,
    public readonly code: ErrorCode | string,
    message: string,
    public readonly extra?: Record<string, unknown>,
  ) {
    super({ message, code, extra }, status);
  }
}

export const badRequest = (code: ErrorCode, message: string, extra?: Record<string, unknown>) =>
  new CodedException(HttpStatus.BAD_REQUEST, code, message, extra);
export const conflict = (code: ErrorCode, message: string, extra?: Record<string, unknown>) =>
  new CodedException(HttpStatus.CONFLICT, code, message, extra);
export const notFound = (message = 'Not found') => new CodedException(HttpStatus.NOT_FOUND, ErrorCodes.NOT_FOUND, message);
