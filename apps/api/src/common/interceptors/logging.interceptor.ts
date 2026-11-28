import { Injectable, NestInterceptor, ExecutionContext, CallHandler, Logger } from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { scrubUrl } from '../util/scrub-url';

/** Logs method, scrubbed URL, status and duration only (no bodies, no tokens, no customer data). */
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    if (context.getType() !== 'http') return next.handle();
    const request = context.switchToHttp().getRequest();
    const { method } = request;
    const url = scrubUrl(request.originalUrl ?? request.url);
    const now = Date.now();

    return next.handle().pipe(
      tap(() => {
        const { statusCode } = context.switchToHttp().getResponse();
        this.logger.log(`${method} ${url} - ${statusCode} - ${Date.now() - now}ms`);
      }),
    );
  }
}
