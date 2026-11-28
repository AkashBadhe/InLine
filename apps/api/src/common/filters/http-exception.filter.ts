import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
  Injectable,
} from '@nestjs/common';
import { Response } from 'express';
import { ErrorLogRepository } from '../logs/error-log.repository';
import { scrubUrl } from '../util/scrub-url';
import { ErrorCodes } from '../error-codes';

const STATUS_CODES: Record<number, string> = {
  400: ErrorCodes.VALIDATION,
  401: ErrorCodes.UNAUTHORIZED,
  403: ErrorCodes.FORBIDDEN,
  404: ErrorCodes.NOT_FOUND,
  429: 'TOO_MANY_REQUESTS',
};

@Catch()
@Injectable()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  constructor(private readonly errorLogs: ErrorLogRepository) {}

  catch(exception: unknown, host: ArgumentsHost) {
    if (host.getType() !== 'http') return;
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest();

    if (response.headersSent) return;

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let code: string = ErrorCodes.INTERNAL;
    let data: Record<string, unknown> | null = null;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      code = STATUS_CODES[status] ?? (status >= 500 ? ErrorCodes.INTERNAL : 'ERROR');
      if (typeof body === 'string') {
        message = body;
      } else if (body && typeof body === 'object') {
        const b = body as any;
        if (Array.isArray(b.message)) {
          message = 'Validation failed';
          data = { fields: b.message };
          code = ErrorCodes.VALIDATION;
        } else {
          message = b.message || message;
        }
        if (b.code) code = b.code;
        if (b.extra) data = { ...(data ?? {}), ...b.extra };
      }
    } else if (exception instanceof Error) {
      // Unexpected: generic message to the caller
      message = 'Internal server error';
    }

    const safeUrl = scrubUrl(request.originalUrl ?? request.url);
    if (status >= 500) {
      this.logger.error(
        `${request.method} ${safeUrl} - ${status} - ${exception instanceof Error ? exception.message : 'error'}`,
        exception instanceof Error ? exception.stack : '',
      );
      // Best effort, never throws, never stores request bodies or customer data
      this.errorLogs
        .write({
          tenantId: request.user?.tenantId ?? null,
          level: 'error',
          message: exception instanceof Error ? exception.message.slice(0, 2000) : message,
          stack: exception instanceof Error ? exception.stack : null,
          status,
          method: request.method,
          url: safeUrl,
          meta: {
            userId: request.user?.userId ?? null,
            paramKeys: Object.keys(request.params ?? {}),
          },
        })
        .catch((err: Error) => this.logger.warn(`Failed to persist error log: ${err.message}`));
    }

    response.status(status).json({
      success: false,
      message,
      data: { code, ...(data ?? {}) },
      timestamp: new Date().toISOString(),
      path: safeUrl,
    });
  }
}
