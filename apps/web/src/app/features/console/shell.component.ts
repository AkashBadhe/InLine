import { Component, inject } from '@angular/core';
import { AsyncPipe } from '@angular/common';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';

/** Layout for every /dashboard page: top bar with business name, navigation and sign-out. */
@Component({
  selector: 'app-console-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, AsyncPipe],
  template: `
    <div class="ds">
      <header class="ds-top">
        <a class="ds-logo" routerLink="/dashboard">InLine</a>
        @if (auth.currentUser$ | async; as user) {
          <span class="ds-biz">{{ user.tenant?.name }}</span>
          <nav class="ds-nav">
            <a routerLink="/dashboard" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: false }">Queues</a>
          </nav>
          <span class="ds-spacer"></span>
          <span class="ds-user">{{ user.name || user.email }}{{ user.role ? ' · ' + user.role : '' }}</span>
          <button class="ds-btn ds-btn-sm" (click)="logout()">Sign out</button>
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

  logout(): void {
    this.auth.logout().subscribe();
  }
}
