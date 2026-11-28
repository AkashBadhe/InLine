import { createParamDecorator, ExecutionContext } from '@nestjs/common';

/** The only source of the tenant for dashboard requests: the authenticated principal. */
export const TenantId = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  return ctx.switchToHttp().getRequest().user?.tenantId;
});
