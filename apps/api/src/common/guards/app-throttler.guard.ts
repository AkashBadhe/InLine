import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { sha256Hex } from '../util/token';

const ENTRY_PATH = /\/public\/entries\/([^/?]+)/;

/**
 * Per-IP limits by default; routes under /public/entries/:token are tracked per token
 * (customers at one venue share a NAT address).
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    return super.canActivate(context);
  }

  protected async getTracker(req: Record<string, any>): Promise<string> {
    const m = ENTRY_PATH.exec(req.originalUrl ?? req.url ?? '');
    if (m) return `entry:${sha256Hex(m[1]).slice(0, 16)}`;
    return req.ip;
  }
}
