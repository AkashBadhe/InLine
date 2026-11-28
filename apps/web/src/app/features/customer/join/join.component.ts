import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { I18nService, TranslatePipe } from '../../../i18n/i18n.service';
import {
  PublicApiService,
  PublicQueue,
  apiErrorCode,
  apiErrorMessage,
  myEntries,
} from '../public-api.service';

@Component({
  selector: 'app-join',
  standalone: true,
  imports: [FormsModule, RouterLink, TranslatePipe],
  template: `
    <div class="cx">
      <div class="cx-wrap">
        @if (loading()) {
          <p class="cx-center cx-sub">{{ 'common.loading' | t }}</p>
        } @else if (notFound()) {
          <div class="cx-card cx-center">
            <p>{{ 'join.notFound' | t }}</p>
          </div>
        } @else if (loadError()) {
          <div class="cx-card cx-center">
            <p>{{ 'common.error' | t }}</p>
            <button class="cx-btn" (click)="load()">{{ 'common.retry' | t }}</button>
          </div>
        } @else if (queue(); as q) {
          <header class="cx-header">
            <div class="cx-business">{{ q.businessName }}{{ q.branchName ? ' · ' + q.branchName : '' }}</div>
            <h1 class="cx-title">{{ q.name }}</h1>
          </header>

          @if (q.state !== 'closed') {
            <div class="cx-card cx-stats">
              <div>
                <div class="cx-stat-value">{{ q.waitingCount }}</div>
                <div class="cx-stat-label">{{ 'join.waitingNow' | t }}</div>
              </div>
              <div>
                <div class="cx-stat-value">{{ waitText(q.estimatedWaitMinutes) }}</div>
                <div class="cx-stat-label">{{ 'join.estimatedWait' | t }}</div>
              </div>
              @if (q.nowServing) {
                <div>
                  <div class="cx-stat-value">{{ q.nowServing }}</div>
                  <div class="cx-stat-label">{{ 'join.nowServing' | t }}</div>
                </div>
              }
            </div>
          }

          @if (existing(); as ex) {
            <div class="cx-card">
              <p class="cx-state">{{ 'join.alreadyIn' | t }} <strong>{{ ex.displayCode }}</strong></p>
              <a class="cx-btn" [routerLink]="['/t', ex.token]">{{ 'join.viewMyToken' | t }}</a>
            </div>
          }

          @if (q.state === 'closed') {
            <div class="cx-banner">{{ 'join.closed' | t }}</div>
          } @else if (q.state === 'paused') {
            <div class="cx-banner">{{ 'join.paused' | t }}</div>
          } @else if (!existing()) {
            <form class="cx-card" (ngSubmit)="submit(q)" novalidate>
              <h2 class="cx-title" style="font-size:1.15rem;margin:0 0 16px">{{ 'join.title' | t }}</h2>

              @if (submitError()) {
                <div class="cx-error">{{ submitError() }}</div>
              }

              <div class="cx-field">
                <label for="name">{{ 'join.name' | t }}</label>
                <input id="name" name="name" autocomplete="name" maxlength="200"
                       [placeholder]="'join.namePlaceholder' | t"
                       [(ngModel)]="name" required />
                @if (touched() && !name.trim()) {
                  <div class="cx-field-error">{{ 'join.nameRequired' | t }}</div>
                }
              </div>

              @if (q.phoneMode !== 'hidden') {
                <div class="cx-field">
                  <label for="phone">{{ (q.phoneMode === 'required' ? 'join.phone' : 'join.phoneOptional') | t }}</label>
                  <input id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" maxlength="40"
                         [(ngModel)]="phone" />
                  @if (touched() && q.phoneMode === 'required' && !phone.trim()) {
                    <div class="cx-field-error">{{ 'join.phoneRequired' | t }}</div>
                  }
                </div>
              }

              @if (q.emailMode !== 'hidden') {
                <div class="cx-field">
                  <label for="email">{{ 'join.email' | t }}</label>
                  <input id="email" name="email" type="email" inputmode="email" autocomplete="email" maxlength="254"
                         [(ngModel)]="email" />
                </div>
              }

              @if (q.askService && q.services.length) {
                <div class="cx-field">
                  <label for="service">{{ 'join.service' | t }}</label>
                  <select id="service" name="service" [(ngModel)]="serviceId" required>
                    <option value="">{{ 'join.selectService' | t }}</option>
                    @for (s of q.services; track s.id) {
                      <option [value]="s.id">{{ s.name }}</option>
                    }
                  </select>
                  @if (touched() && !serviceId) {
                    <div class="cx-field-error">{{ 'join.serviceRequired' | t }}</div>
                  }
                </div>
              }

              @if (q.askPartySize) {
                <div class="cx-field">
                  <label>{{ 'join.partySize' | t }}</label>
                  <div class="cx-stepper">
                    <button type="button" (click)="partySize = partySize - 1" [disabled]="partySize <= 1" aria-label="-">−</button>
                    <span>{{ partySize }}</span>
                    <button type="button" (click)="partySize = partySize + 1" [disabled]="partySize >= q.maxPartySize" aria-label="+">+</button>
                  </div>
                </div>
              }

              <button class="cx-btn" type="submit" [disabled]="submitting()">
                {{ (submitting() ? 'join.submitting' : 'join.submit') | t }}
              </button>
              @if (q.phoneMode !== 'required') {
                <p class="cx-note">{{ 'join.noPhoneNote' | t }}</p>
              }
            </form>
          }
        }
      </div>
    </div>
  `,
})
export class JoinComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(PublicApiService);
  private readonly i18n = inject(I18nService);

  readonly loading = signal(true);
  readonly notFound = signal(false);
  readonly loadError = signal(false);
  readonly queue = signal<PublicQueue | null>(null);
  readonly existing = signal<{ token: string; displayCode: string } | null>(null);
  readonly submitting = signal(false);
  readonly submitError = signal<string | null>(null);
  readonly touched = signal(false);

  name = '';
  phone = '';
  email = '';
  serviceId = '';
  partySize = 1;

  private slug = '';
  /** Reused across retries so a double tap or flaky network cannot create two entries. */
  private clientRequestId = newRequestId();

  ngOnInit(): void {
    this.slug = this.route.snapshot.paramMap.get('slug') ?? '';
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.notFound.set(false);
    this.loadError.set(false);
    this.api.getQueue(this.slug).subscribe({
      next: (q) => {
        this.queue.set(q);
        this.loading.set(false);
        this.checkExisting();
      },
      error: (err) => {
        this.loading.set(false);
        if (apiErrorCode(err) === 'NOT_FOUND') this.notFound.set(true);
        else this.loadError.set(true);
      },
    });
  }

  /** If this browser already holds an active token for the queue, offer it instead of a second join. */
  private checkExisting(): void {
    const saved = myEntries.get(this.slug);
    if (!saved) return;
    this.api.getEntry(saved.token).subscribe({
      next: (e) => {
        if (['waiting', 'called', 'serving'].includes(e.status)) this.existing.set(saved);
        else myEntries.clearToken(saved.token);
      },
      error: () => myEntries.clearToken(saved.token),
    });
  }

  waitText(min: number | null): string {
    if (min === null || min === undefined) return '–';
    if (min < 1) return this.i18n.t('common.lessThanMinute');
    return this.i18n.t('common.minutes', { n: Math.round(min) });
  }

  submit(q: PublicQueue): void {
    this.touched.set(true);
    this.submitError.set(null);
    if (!this.name.trim()) return;
    if (q.phoneMode === 'required' && !this.phone.trim()) return;
    if (q.askService && q.services.length && !this.serviceId) return;

    this.submitting.set(true);
    this.api
      .join(this.slug, {
        name: this.name.trim(),
        phone: this.phone.trim() || undefined,
        email: this.email.trim() || undefined,
        serviceId: q.askService && this.serviceId ? this.serviceId : undefined,
        partySize: q.askPartySize ? this.partySize : undefined,
        locale: this.i18n.locale(),
        clientRequestId: this.clientRequestId,
      })
      .subscribe({
        next: (r) => {
          myEntries.set(this.slug, { token: r.entryToken, displayCode: r.displayCode });
          this.router.navigate(['/t', r.entryToken]);
        },
        error: (err) => {
          this.submitting.set(false);
          this.submitError.set(apiErrorMessage(err) ?? this.i18n.t('common.error'));
          // a validation failure is final for this request id; let the next attempt start fresh
          if (apiErrorCode(err) !== 'NETWORK') this.clientRequestId = newRequestId();
        },
      });
  }
}

function newRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  // fallback for older browsers / non-secure contexts (plain http on a LAN IP)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}
