import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '../../user/user.entity';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { CodedException, ErrorCodes } from '../../common/error-codes';

/** If @Roles(...) is present the user's single role must be listed, otherwise any role passes. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles || requiredRoles.length === 0) return true;
    const { user } = context.switchToHttp().getRequest();
    if (user && requiredRoles.includes(user.role)) return true;
    throw new CodedException(403, ErrorCodes.FORBIDDEN, 'Insufficient permissions');
  }
}
