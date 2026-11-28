import { Component, inject } from '@angular/core';
import { AsyncPipe } from '@angular/common';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { User } from '../../core/models/auth.models';

/** Layout for every /dashboard page: top bar with business name, navigation and sign-out. */
@Component({
  selector: 'app-console-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, AsyncPipe],
  template: `
    <div class="ds">
      <header class="ds-top">
        @if (auth.currentUser$ | async; as user) {
          <a class="ds-brand" routerLink="/dashboard" [title]="user.tenant?.name ?? 'InLine'">
            <span class="ds-logo">InLine</span>
            @if (user.tenant?.name) {
              <span class="ds-biz">{{ user.tenant?.name }}</span>
            }
          </a>
          <nav class="ds-nav">
            <a routerLink="/dashboard" routerLinkActive="active">Queues</a>
          </nav>
          <span class="ds-spacer"></span>
          <div class="ds-account" [title]="accountLabel(user)">
            <span class="ds-avatar" aria-hidden="true">{{ initials(user) }}</span>
            <span class="ds-account-text">
              <span class="ds-account-name">{{ user.name || user.email }}</span>
              @if (user.role) {
                <span class="ds-account-role">{{ user.role }}</span>
              }
            </span>
          </div>
          <button class="ds-btn ds-btn-sm" (click)="logout()">Sign out</button>
        } @else {
          <a class="ds-brand" routerLink="/dashboard"><span class="ds-logo">InLine</span></a>
        }
      </header>
      <main class="ds-main">
        <router-outlet />
      </main>
    </div>
  `,
})
export class ConsoleShellComponent {
  readonly auth = inject(AuthService);

  initials(user: User): string {
    const source = (user.name || user.email || '?').trim();
    const parts = source.split(/[\s@._-]+/).filter(Boolean);
    const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : source.slice(0, 2);
    return letters.toUpperCase();
  }

  accountLabel(user: User): string {
    return [user.name || user.email, user.role].filter(Boolean).join(' · ');
  }

  logout(): void {
    this.auth.logout().subscribe();
  }
}
