import { UserRole } from '../user/user.entity';

/** The principal attached to `request.user`. The only source of tenant for dashboard calls. */
export interface AuthenticatedUser {
  userId: string;
  tenantId: string;
  role: UserRole;
  email: string;
}
