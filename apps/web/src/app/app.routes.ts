import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/guards/auth.guard';

export const routes: Routes = [
  {
    path: '',
    redirectTo: '/dashboard',
    pathMatch: 'full',
  },
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () =>
      import('./features/auth/login/login.component').then(
        (m) => m.LoginComponent
      ),
  },
  {
    path: 'register',
    canActivate: [guestGuard],
    loadComponent: () =>
      import('./features/auth/register/register.component').then(
        (m) => m.RegisterComponent
      ),
  },
  {
    path: 'auth/callback',
    loadComponent: () =>
      import('./features/auth/oauth-callback/oauth-callback.component').then(
        (m) => m.OAuthCallbackComponent
      ),
  },
  // ---- public customer pages (no login) ----
  {
    path: 'q/:slug',
    loadComponent: () =>
      import('./features/customer/join/join.component').then((m) => m.JoinComponent),
  },
  {
    path: 't/:token',
    loadComponent: () =>
      import('./features/customer/status/status.component').then(
        (m) => m.EntryStatusComponent
      ),
  },
  // ---- business dashboard (login required) ----
  {
    path: 'dashboard',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/console/shell.component').then((m) => m.ConsoleShellComponent),
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/console/queues/queues.component').then((m) => m.QueuesComponent),
      },
      {
        path: 'queues/:id',
        loadComponent: () =>
          import('./features/console/live/live-board.component').then((m) => m.LiveBoardComponent),
      },
      {
        path: 'queues/:id/settings',
        loadComponent: () =>
          import('./features/console/settings/queue-settings.component').then(
            (m) => m.QueueSettingsComponent
          ),
      },
    ],
  },
  {
    path: 'unauthorized',
    loadComponent: () =>
      import('./shared/components/unauthorized/unauthorized.component').then(
        (m) => m.UnauthorizedComponent
      ),
  },
  {
    path: '**',
    loadComponent: () =>
      import('./shared/components/not-found/not-found.component').then(
        (m) => m.NotFoundComponent
      ),
  },
];
