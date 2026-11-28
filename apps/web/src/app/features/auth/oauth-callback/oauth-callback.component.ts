import { Component, OnInit, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';

/**
 * Landing page after Google sign-in. The API has already set the refresh cookie; this
 * exchanges it for a session (same storage as email login) and goes to the dashboard.
 */
@Component({
  selector: 'app-oauth-callback',
  standalone: true,
  imports: [RouterLink],
  template: `
    <div class="callback-container">
      <div class="callback-card">
        @if (failed) {
          <h1>Sign-in failed</h1>
          <p>We couldn't complete Google sign-in.</p>
          <a routerLink="/login">Back to sign in</a>
        } @else {
          <p>Signing you in...</p>
        }
      </div>
    </div>
  `,
  styles: [
    `
      .callback-container {
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
        padding: 20px;
      }
      .callback-card {
        background: white;
        border-radius: 12px;
        padding: 40px;
        max-width: 420px;
        width: 100%;
        text-align: center;
        color: #2d3748;
      }
      h1 {
        margin: 0 0 12px;
        font-size: 22px;
      }
      a {
        color: #667eea;
        font-weight: 600;
        text-decoration: none;
      }
    `,
  ],
})
export class OAuthCallbackComponent implements OnInit {
  private authService = inject(AuthService);
  private router = inject(Router);

  failed = false;

  ngOnInit(): void {
    this.authService.completeOAuthLogin().subscribe({
      next: () => this.router.navigate(['/dashboard']),
      error: () => (this.failed = true),
    });
  }
}
