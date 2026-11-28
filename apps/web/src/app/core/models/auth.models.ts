export type StaffRole = 'owner' | 'manager' | 'staff';

// User as returned by the API (/auth/me, login, register)
export interface User {
  id: string;
  email: string;
  name?: string;
  role?: StaffRole;
  tenant?: { id: string; name: string; timezone: string; defaultLocale: string };
  /** Legacy starter field; kept optional so old screens still compile. */
  roles?: UserRole[];
  provider?: string;
  isActive?: boolean;
}

// User roles enum
export enum UserRole {
  USER = 'user',
  ADMIN = 'admin',
}

// Login request
export interface LoginRequest {
  email: string;
  password: string;
}

// Register request (creates a business with you as owner)
export interface RegisterRequest {
  businessName: string;
  ownerName: string;
  email: string;
  password: string;
  timezone?: string;
}

// Auth response
export interface AuthResponse {
  success: boolean;
  message: string;
  data: {
    accessToken: string;
    user: User;
  };
}

// API response wrapper
export interface ApiResponse<T = any> {
  success: boolean;
  message: string;
  data: T;
}
