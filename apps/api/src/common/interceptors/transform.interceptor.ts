import { Injectable, NestInterceptor, ExecutionContext, CallHandler, StreamableFile } from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

export interface Response<T> {
  success: boolean;
  message: string;
  data: T;
}

@Injectable()
export class TransformInterceptor<T> implements NestInterceptor<T, Response<T>> {
  intercept(context: ExecutionContext, next: CallHandler): Observable<Response<T>> {
    if (context.getType() !== 'http') return next.handle();
    return next.handle().pipe(
      map((data) => {
        // Binary payloads (QR download) and pre-wrapped responses pass through untouched
        if (data instanceof StreamableFile || Buffer.isBuffer(data)) return data;
        if (data && typeof data === 'object' && 'success' in data) return data;
        return {
          success: true,
          message: data?.message || 'Operation successful',
          data: data?.data !== undefined ? data.data : data,
        };
      }),
    );
  }
}
