import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';
import { Branch, ConsoleApiService, PhoneMode, QueueConfig, errorText } from '../console-api.service';

/** Starting points for common businesses. They only pre-fill the form; everything stays editable. */
const PRESETS: Record<string, { label: string; askPartySize: boolean; askService: boolean; defaultServiceMinutes: number; ticketPrefix: string; phoneMode: PhoneMode }> = {
  restaurant: { label: 'Restaurant / cafe', askPartySize: true, askService: false, defaultServiceMinutes: 20, ticketPrefix: 'T', phoneMode: 'optional' },
  salon: { label: 'Salon / barber', askPartySize: false, askService: true, defaultServiceMinutes: 25, ticketPrefix: 'S', phoneMode: 'optional' },
  clinic: { label: 'Clinic / doctor', askPartySize: false, askService: true, defaultServiceMinutes: 10, ticketPrefix: 'C', phoneMode: 'optional' },
  general: { label: 'Other', askPartySize: false, askService: false, defaultServiceMinutes: 10, ticketPrefix: 'A', phoneMode: 'optional' },
};

@Component({
  selector: 'app-queues',
  standalone: true,
  imports: [FormsModule, RouterLink],
  template: `
    <div class="ds-page-head">
      <div>
        <h1>Queues</h1>
        <p class="ds-sub">Create a queue, share its link or QR code, and run it live.</p>
      </div>
      <span class="ds-spacer" style="flex:1"></span>
      @if (canManage()) {
        <button class="ds-btn ds-btn-primary" (click)="openCreate()">+ New queue</button>
      }
    </div>

    @if (error()) {
      <div class="ds-error">{{ error() }}</div>
    }

    @if (loading()) {
      <p class="ds-muted">Loading…</p>
    } @else if (!queues().length) {
      <div class="ds-card ds-empty">
        <p>No queues yet.</p>
        @if (canManage()) {
          <button class="ds-btn ds-btn-primary" (click)="openCreate()">Create your first queue</button>
        } @else {
          <p>Ask your manager to create one.</p>
        }
      </div>
    } @else {
      <div class="ds-grid ds-grid-3">
        @for (q of queues(); track q.id) {
          <div class="ds-card ds-qcard">
            <div style="display:flex;align-items:center;gap:8px">
              <a class="ds-qcard-title" [routerLink]="['/dashboard/queues', q.id]">{{ q.name }}</a>
              <span class="ds-spacer" style="flex:1"></span>
              @if (!q.isActive) {
                <span class="ds-tag ds-tag-off">Closed</span>
              } @else if (!q.acceptingJoins) {
                <span class="ds-tag ds-tag-warn">Paused</span>
              } @else {
                <span class="ds-tag ds-tag-ok">Open</span>
              }
            </div>
            <div class="ds-muted" style="font-size:0.85rem">{{ branchName(q.branchId) }} · tokens {{ q.ticketPrefix }}-001</div>
            <div class="ds-link-box">
              <input [value]="links()[q.id] || ''" readonly (focus)="$any($event.target).select()" aria-label="Join link" />
              <button class="ds-btn ds-btn-sm" (click)="copy(q.id)">{{ copied() === q.id ? 'Copied' : 'Copy' }}</button>
            </div>
            <div style="display:flex;gap:8px">
              <a class="ds-btn ds-btn-primary" [routerLink]="['/dashboard/queues', q.id]">Open live board</a>
              @if (canManage()) {
                <a class="ds-btn" [routerLink]="['/dashboard/queues', q.id, 'settings']">Settings</a>
              }
            </div>
          </div>
        }
      </div>
    }

    @if (creating()) {
      <div class="ds-modal-back" (click)="creating.set(false)">
        <form class="ds-modal" (click)="$event.stopPropagation()" (ngSubmit)="create()">
          <h2>New queue</h2>
          @if (formError()) {
            <div class="ds-error">{{ formError() }}</div>
          }
          <div class="ds-field">
            <label>Type of business</label>
            <select name="preset" [(ngModel)]="preset" (ngModelChange)="applyPreset()">
              @for (p of presetKeys; track p) {
                <option [value]="p">{{ presets[p].label }}</option>
              }
            </select>
            <div class="ds-hint">Pre-fills sensible settings. You can change them any time.</div>
          </div>
          <div class="ds-field">
            <label>Queue name</label>
            <input name="name" [(ngModel)]="form.name" required maxlength="120" placeholder="e.g. Walk-ins" />
          </div>
          @if (branches().length > 1) {
            <div class="ds-field">
              <label>Branch</label>
              <select name="branch" [(ngModel)]="form.branchId">
                @for (b of branches(); track b.id) {
                  <option [value]="b.id">{{ b.name }}</option>
                }
              </select>
            </div>
          }
          <div class="ds-inline">
            <div class="ds-field">
              <label>Token prefix</label>
              <input name="prefix" [(ngModel)]="form.ticketPrefix" maxlength="8" />
            </div>
            <div class="ds-field">
              <label>Minutes per customer</label>
              <input name="mins" type="number" min="1" max="480" [(ngModel)]="form.defaultServiceMinutes" />
            </div>
          </div>
          <div class="ds-field">
            <label>Customer phone number</label>
            <select name="phone" [(ngModel)]="form.phoneMode">
              <option value="optional">Optional (name only is fine)</option>
              <option value="required">Required</option>
              <option value="hidden">Don't ask</option>
            </select>
          </div>
          <label class="ds-check"><input type="checkbox" name="party" [(ngModel)]="form.askPartySize" /> Ask number of people</label>
          @if (presets[preset].askService) {
            <p class="ds-hint ds-muted" style="font-size:0.82rem">Next you'll add your services (e.g. Haircut, Consultation) so customers can pick one.</p>
          }
          <div class="ds-modal-foot">
            <button type="button" class="ds-btn" (click)="creating.set(false)">Cancel</button>
            <button type="submit" class="ds-btn ds-btn-primary" [disabled]="saving() || !form.name.trim()">
              {{ saving() ? 'Creating…' : 'Create queue' }}
            </button>
          </div>
        </form>
      </div>
    }
  `,
})
export class QueuesComponent implements OnInit {
  private readonly api = inject(ConsoleApiService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly queues = signal<QueueConfig[]>([]);
  readonly branches = signal<Branch[]>([]);
  readonly links = signal<Record<string, string>>({});
  readonly copied = signal<string | null>(null);
  readonly creating = signal(false);
  readonly saving = signal(false);
  readonly formError = signal<string | null>(null);
  /** Staff can run queues; only owners and managers can create or configure them (the API enforces this too). */
  canManage(): boolean {
    return ['owner', 'manager'].includes(this.auth.currentUser?.role ?? 'owner');
  }

  readonly presets = PRESETS;
  readonly presetKeys = Object.keys(PRESETS);
  preset = 'general';
  form = this.blankForm();

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    forkJoin({ queues: this.api.queues(), branches: this.api.branches() }).subscribe({
      next: ({ queues, branches }) => {
        this.queues.set(queues);
        this.branches.set(branches);
        this.loading.set(false);
        for (const q of queues) {
          this.api.joinLink(q.id).subscribe((l) => this.links.update((m) => ({ ...m, [q.id]: l.url })));
        }
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(errorText(err, 'Could not load your queues.'));
      },
    });
  }

  branchName(id: string): string {
    return this.branches().find((b) => b.id === id)?.name ?? '';
  }

  copy(id: string): void {
    const url = this.links()[id];
    if (!url) return;
    navigator.clipboard?.writeText(url).then(() => {
      this.copied.set(id);
      setTimeout(() => this.copied.set(null), 1500);
    });
  }

  openCreate(): void {
    this.preset = 'general';
    this.form = this.blankForm();
    this.formError.set(null);
    this.creating.set(true);
  }

  applyPreset(): void {
    const p = PRESETS[this.preset];
    this.form = { ...this.form, askPartySize: p.askPartySize, askService: p.askService, defaultServiceMinutes: p.defaultServiceMinutes, ticketPrefix: p.ticketPrefix, phoneMode: p.phoneMode };
  }

  create(): void {
    if (!this.form.name.trim()) return;
    const branchId = this.form.branchId || this.branches()[0]?.id;
    if (!branchId) {
      this.formError.set('Your business has no branch yet.');
      return;
    }
    this.saving.set(true);
    this.formError.set(null);
    this.api
      .createQueue({
        branchId,
        name: this.form.name.trim(),
        ticketPrefix: this.form.ticketPrefix.trim() || 'A',
        defaultServiceMinutes: Number(this.form.defaultServiceMinutes) || 10,
        phoneMode: this.form.phoneMode,
        askPartySize: this.form.askPartySize,
        // Asking for a service with no services defined would block every customer,
        // so it is switched on only when the first service is added (in Settings).
        askService: false,
      })
      .subscribe({
        next: (q) => {
          this.saving.set(false);
          this.creating.set(false);
          if (PRESETS[this.preset].askService) {
            this.router.navigate(['/dashboard/queues', q.id, 'settings']);
          } else {
            this.load();
          }
        },
        error: (err) => {
          this.saving.set(false);
          this.formError.set(errorText(err, 'Could not create the queue.'));
        },
      });
  }

  private blankForm() {
    return {
      name: '',
      branchId: '',
      ticketPrefix: 'A',
      defaultServiceMinutes: 10,
      phoneMode: 'optional' as PhoneMode,
      askPartySize: false,
      askService: false,
    };
  }
}
