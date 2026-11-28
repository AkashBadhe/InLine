import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { BehaviorSubject, Observable, tap, map, catchError, of } from 'rxjs';
import { Router } from '@angular/router';
import { environment } from '../../../environments/environment';
import {
  User,
  LoginRequest,
  RegisterRequest,
  AuthResponse,
  ApiResponse,
  UserRole,
} from '../models/auth.models';

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly apiUrl = `${environment.apiUrl}/auth`;

  private currentUserSubject = new BehaviorSubject<User | null>(null);
  public currentUser$ = this.currentUserSubject.asObservable();

  private accessTokenSubject = new BehaviorSubject<string | null>(null);
  public accessToken$ = this.accessTokenSubject.asObservable();

  constructor() {
    // Try to restore user session on app init
    this.restoreSession();
  }

  /**
   * Get current user value
   */
  get currentUser(): User | null {
    return this.currentUserSubject.value;
  }

  /**
   * Get access token value
   */
  get accessToken(): string | null {
    return this.accessTokenSubject.value;
  }

  /**
   * Check if user is authenticated
   */
  isAuthenticated(): boolean {
    return !!this.currentUser && !!this.accessToken;
  }

  /**
   * Check if user has specific role
   */
  hasRole(role: UserRole): boolean {
    return this.currentUser?.roles?.includes(role) ?? false;
  }

  /**
   * Register new user
   */
  register(data: RegisterRequest): Observable<AuthResponse> {
    return this.http
      .post<AuthResponse>(`${this.apiUrl}/register`, data, {
        withCredentials: true,
      })
      .pipe(
        tap((response) => {
          if (response.success) {
            this.setSession(response.data.accessToken, response.data.user);
          }
        })
      );
  }

  /**
   * Login with email and password
   */
  login(data: LoginRequest): Observable<AuthResponse> {
    return this.http
      .post<AuthResponse>(`${this.apiUrl}/login`, data, {
        withCredentials: true,
      })
      .pipe(
        tap((response) => {
          if (response.success) {
            this.setSession(response.data.accessToken, response.data.user);
          }
        })
      );
  }

  /**
   * Logout user
   */
  logout(): Observable<any> {
    return this.http
      .post(`${this.apiUrl}/logout`, {}, { withCredentials: true })
      .pipe(
        tap(() => {
          this.clearSession();
          this.router.navigate(['/login']);
        }),
        catchError(() => {
          // Even if API call fails, clear local session
          this.clearSession();
          this.router.navigate(['/login']);
          return of(null);
        })
      );
  }

  /**
   * Refresh access token
   */
  refreshToken(): Observable<{ accessToken: string } | null> {
    return this.http
      .post<ApiResponse<{ accessToken: string }>>(
        `${this.apiUrl}/refresh`,
        {},
        { withCredentials: true }
      )
      .pipe(
        map((response) => {
          if (response.success && response.data.accessToken) {
            this.accessTokenSubject.next(response.data.accessToken);
            localStorage.setItem('accessToken', response.data.accessToken);
            return { accessToken: response.data.accessToken };
          }
          return null;
        }),
        catchError(() => {
          this.clearSession();
          return of(null);
        })
      );
  }

  /**
   * Get current user from API
   */
  getCurrentUser(): Observable<User | null> {
    return this.http
      .get<ApiResponse<User>>(`${this.apiUrl}/me`, {
        withCredentials: true,
      })
      .pipe(
        map((response) => {
          if (response.success && response.data) {
            this.currentUserSubject.next(response.data);
            return response.data;
          }
          return null;
        }),
        catchError(() => {
          return of(null);
        })
      );
  }

  /**
   * OAuth login (Google): full-page navigation to the API, which redirects to Google.
   */
  loginWithOAuth(provider: 'google'): void {
    window.location.href = environment.oauth[`${provider}Url`];
  }

  /**
   * Finish OAuth sign-in. The API set the httpOnly refresh cookie before redirecting here,
   * so exchange it for `{ user, accessToken }` and store the session like email login.
   */
  completeOAuthLogin(): Observable<AuthResponse> {
    return this.http
      .post<AuthResponse>(`${this.apiUrl}/refresh`, {}, { withCredentials: true })
      .pipe(
        tap((response) => {
          if (response.success && response.data?.accessToken && response.data?.user) {
            this.setSession(response.data.accessToken, response.data.user);
          } else {
            throw new Error('OAuth sign-in failed');
          }
        })
      );
  }

  /**
   * Set user session
   */
  private setSession(accessToken: string, user: User): void {
    this.accessTokenSubject.next(accessToken);
    this.currentUserSubject.next(user);
    localStorage.setItem('accessToken', accessToken);
    localStorage.setItem('user', JSON.stringify(user));
  }

  /**
   * Clear user session
   */
  private clearSession(): void {
    this.accessTokenSubject.next(null);
    this.currentUserSubject.next(null);
    localStorage.removeItem('accessToken');
    localStorage.removeItem('user');
  }

  /**
   * Restore session from localStorage
   */
  private restoreSession(): void {
    const token = localStorage.getItem('accessToken');
    const userStr = localStorage.getItem('user');

    if (token && userStr) {
      try {
        const user = JSON.parse(userStr);
        this.accessTokenSubject.next(token);
        this.currentUserSubject.next(user);
        
        // Verify session is still valid
        this.getCurrentUser().subscribe();
      } catch (error) {
        this.clearSession();
      }
    }
  }
}
