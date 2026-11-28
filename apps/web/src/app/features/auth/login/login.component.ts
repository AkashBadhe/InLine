import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';

/** Messages for the safe codes the API puts in `/login?error=<code>`. Raw query text is never shown. */
const OAUTH_ERRORS: Record<string, string> = {
  google_not_configured: 'Google sign-in is not configured on this server.',
  google_denied: 'Google sign-in was cancelled.',
  invalid_state: 'Your Google sign-in session expired. Please try again.',
  email_not_verified: 'Your Google account email is not verified.',
  account_disabled: 'This account is disabled. Contact your business owner.',
  account_conflict: 'This email is already linked to a different Google account.',
  oauth_failed: "We couldn't complete Google sign-in. Please try again.",
};

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink],
  templateUrl: './login.component.html',
  styleUrls: ['./login.component.scss'],
})
export class LoginComponent {
  private fb = inject(FormBuilder);
  private authService = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  loginForm: FormGroup;
  loading = false;
  errorMessage = '';

  constructor() {
    this.loginForm = this.fb.group({
      email: ['', [Validators.required, Validators.email]],
      password: ['', [Validators.required, Validators.minLength(6)]],
    });
    const code = this.route.snapshot.queryParamMap.get('error');
    if (code) {
      this.errorMessage = OAUTH_ERRORS[code] ?? 'Sign-in failed. Please try again.';
    }
  }

  loginWithGoogle(): void {
    this.authService.loginWithOAuth('google');
  }

  onSubmit(): void {
    if (this.loginForm.invalid) {
      return;
    }

    this.loading = true;
    this.errorMessage = '';

    this.authService.login(this.loginForm.value).subscribe({
      next: () => {
        this.router.navigate(['/dashboard']);
      },
      error: (error) => {
        this.errorMessage = error.error?.message || 'Login failed. Please try again.';
        this.loading = false;
      },
      complete: () => {
        this.loading = false;
      },
    });
  }
}
