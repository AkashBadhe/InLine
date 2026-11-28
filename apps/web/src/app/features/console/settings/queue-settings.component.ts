import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CatalogService, ConsoleApiService, QueueConfig, Resource, errorText } from '../console-api.service';

type Form = Pick<
  QueueConfig,
  | 'name'
  | 'ticketPrefix'
  | 'defaultServiceMinutes'
  | 'noShowGraceSeconds'
  | 'phoneMode'
  | 'emailMode'
  | 'askPartySize'
  | 'maxPartySize'
  | 'askService'
  | 'priorityEnabled'
  | 'isActive'
  | 'acceptingJoins'
> & { approachingPositions: number | null; approachingMinutes: number | null; maxWaiting: number | null };

@Component({
  selector: 'app-queue-settings',
  standalone: true,
  imports: [FormsModule, RouterLink],
  template: `
    <div class="ds-page-head">
      <div>
        <a class="ds-crumb" [routerLink]="['/dashboard/queues', queueId]">← Live board</a>
        <h1>Queue settings</h1>
      </div>
    </div>

    @if (error()) {
      <div class="ds-error">{{ error() }}</div>
    }
    @if (saved()) {
      <div class="ds-ok">Saved.</div>
    }

    @if (form; as f) {
      <div class="ds-grid" style="grid-template-columns:repeat(auto-fit,minmax(340px,1fr));align-items:start">
        <form class="ds-card" (ngSubmit)="save()">
          <h2>General</h2>
          <div class="ds-field">
            <label>Queue name</label>
            <input name="name" [(ngModel)]="f.name" required maxlength="120" />
          </div>
          <div class="ds-inline">
            <div class="ds-field">
              <label>Token prefix</label>
              <input name="prefix" [(ngModel)]="f.ticketPrefix" maxlength="8" />
            </div>
            <div class="ds-field">
              <label>Minutes per customer</label>
              <input name="mins" type="number" min="1" max="480" [(ngModel)]="f.defaultServiceMinutes" />
              <div class="ds-hint">Used for wait estimates until real data builds up.</div>
            </div>
          </div>
          <div class="ds-inline">
            <div class="ds-field">
              <label>No-show after (seconds)</label>
              <input name="grace" type="number" min="30" max="3600" [(ngModel)]="f.noShowGraceSeconds" />
              <div class="ds-hint">Time a called customer has to arrive.</div>
            </div>
            <div class="ds-field">
              <label>Max waiting (optional)</label>
              <input name="maxw" type="number" min="1" [(ngModel)]="f.maxWaiting" />
              <div class="ds-hint">Joining stops when this many are waiting.</div>
            </div>
          </div>

          <h2 style="margin-top:8px">What customers enter</h2>
          <div class="ds-field">
            <label>Mobile number</label>
            <select name="phone" [(ngModel)]="f.phoneMode">
              <option value="optional">Optional (name only is fine)</option>
              <option value="required">Required</option>
              <option value="hidden">Don't ask</option>
            </select>
          </div>
          <div class="ds-field">
            <label>Email</label>
            <select name="email" [(ngModel)]="f.emailMode">
              <option value="optional">Optional</option>
              <option value="hidden">Don't ask</option>
            </select>
          </div>
          <label class="ds-check"><input type="checkbox" name="party" [(ngModel)]="f.askPartySize" /> Ask number of people</label>
          @if (f.askPartySize) {
            <div class="ds-field">
              <label>Largest group</label>
              <input name="maxp" type="number" min="1" max="100" [(ngModel)]="f.maxPartySize" />
            </div>
          }
          <label class="ds-check"><input type="checkbox" name="svc" [(ngModel)]="f.askService" /> Let customers pick a service</label>
          @if (f.askService && !activeServiceCount()) {
            <div class="ds-error" style="font-size:0.82rem">Add at least one service (right) first, or customers won't be able to join.</div>
          }
          <label class="ds-check"><input type="checkbox" name="prio" [(ngModel)]="f.priorityEnabled" /> Allow staff to mark priority customers</label>

          <h2 style="margin-top:8px">“Your turn is coming” alert</h2>
          <div class="ds-inline">
            <div class="ds-field">
              <label>When this many are ahead</label>
              <input name="apos" type="number" min="1" max="50" [(ngModel)]="f.approachingPositions" />
            </div>
            <div class="ds-field">
              <label>Or this many minutes away</label>
              <input name="amin" type="number" min="1" max="240" [(ngModel)]="f.approachingMinutes" />
            </div>
          </div>
          <div class="ds-hint" style="margin:-6px 0 12px">Leave both empty to turn the alert off.</div>

          <h2 style="margin-top:8px">Status</h2>
          <label class="ds-check"><input type="checkbox" name="open" [(ngModel)]="f.isActive" /> Queue is open today</label>
          <label class="ds-check"><input type="checkbox" name="joins" [(ngModel)]="f.acceptingJoins" /> Accept new customers</label>

          <div class="ds-modal-foot">
            <button class="ds-btn ds-btn-primary" type="submit" [disabled]="saving() || !f.name.trim()">{{ saving() ? 'Saving…' : 'Save settings' }}</button>
          </div>
        </form>

        <div class="ds-grid">
          <div class="ds-card">
            <h2>Services <span class="ds-count">{{ services().length }}</span></h2>
            <p class="ds-muted" style="font-size:0.85rem;margin-top:-6px">e.g. Haircut 30 min, Consultation 10 min. Durations improve wait estimates.</p>
            @for (s of services(); track s.id) {
              <div class="ds-row">
                <div class="ds-who">
                  <div class="ds-who-name">{{ s.name }} @if (!s.isActive) { <span class="ds-tag">Hidden</span> }</div>
                  <div class="ds-who-meta">{{ s.durationMinutes ? s.durationMinutes + ' min' : 'Default duration' }}</div>
                </div>
                <button class="ds-btn ds-btn-sm" (click)="toggleService(s)">{{ s.isActive ? 'Hide' : 'Show' }}</button>
                <button class="ds-btn ds-btn-sm ds-btn-danger" (click)="removeService(s)">Remove</button>
              </div>
            }
            <form style="display:flex;gap:6px;margin-top:10px" (ngSubmit)="addService()">
              <input class="ds-btn" style="flex:2;text-align:left" name="sname" placeholder="Service name" [(ngModel)]="newService.name" maxlength="120" />
              <input class="ds-btn" style="flex:1;min-width:0" name="smin" type="number" min="1" max="480" placeholder="min" [(ngModel)]="newService.minutes" />
              <button class="ds-btn ds-btn-primary" type="submit" [disabled]="!newService.name.trim()">Add</button>
            </form>
          </div>

          <div class="ds-card">
            <h2>Counters, tables or staff <span class="ds-count">{{ resources().length }}</span></h2>
            <p class="ds-muted" style="font-size:0.85rem;margin-top:-6px">How many customers you serve at once. With none, InLine assumes one.</p>
            @for (r of resources(); track r.id) {
              <div class="ds-row">
                <div class="ds-who">
                  <div class="ds-who-name">{{ r.name }}</div>
                  <div class="ds-who-meta">{{ r.type }}{{ r.isActive ? '' : ' · on break' }}</div>
                </div>
                <button class="ds-btn ds-btn-sm ds-btn-danger" (click)="removeResource(r)">Remove</button>
              </div>
            }
            <form style="display:flex;gap:6px;margin-top:10px" (ngSubmit)="addResource()">
              <input class="ds-btn" style="flex:2;text-align:left" name="rname" placeholder="e.g. Counter 1, Table 4, Dr. Rao" [(ngModel)]="newResource.name" maxlength="120" />
              <select class="ds-btn" style="flex:1" name="rtype" [(ngModel)]="newResource.type">
                <option value="counter">Counter</option>
                <option value="table">Table</option>
                <option value="provider">Staff</option>
              </select>
              <button class="ds-btn ds-btn-primary" type="submit" [disabled]="!newResource.name.trim()">Add</button>
            </form>
          </div>

          <div class="ds-card">
            <h2>Delete queue</h2>
            <p class="ds-muted" style="font-size:0.85rem">Only possible before anyone has joined. Otherwise close it above to keep its history.</p>
            <button class="ds-btn ds-btn-danger" (click)="deleteQueue()">Delete this queue</button>
          </div>
        </div>
      </div>
    } @else if (!error()) {
      <p class="ds-muted">Loading…</p>
    }
  `,
})
export class QueueSettingsComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(ConsoleApiService);

  queueId = '';
  form: Form | null = null;
  readonly services = signal<CatalogService[]>([]);
  readonly resources = signal<Resource[]>([]);
  readonly error = signal<string | null>(null);
  readonly saved = signal(false);
  readonly saving = signal(false);
  newService = { name: '', minutes: null as number | null };
  newResource = { name: '', type: 'counter' as Resource['type'] };

  ngOnInit(): void {
    this.queueId = this.route.snapshot.paramMap.get('id') ?? '';
    this.api.queue(this.queueId).subscribe({
      next: (q) => (this.form = this.toForm(q)),
      error: (err) => this.error.set(errorText(err, 'Could not load this queue.')),
    });
    this.loadServices();
    this.loadResources();
  }

  private toForm(q: QueueConfig): Form {
    return {
      name: q.name,
      ticketPrefix: q.ticketPrefix,
      defaultServiceMinutes: q.defaultServiceMinutes,
      noShowGraceSeconds: q.noShowGraceSeconds,
      phoneMode: q.phoneMode,
      emailMode: q.emailMode,
      askPartySize: q.askPartySize,
      maxPartySize: q.maxPartySize,
      askService: q.askService,
      priorityEnabled: q.priorityEnabled,
      isActive: q.isActive,
      acceptingJoins: q.acceptingJoins,
      approachingPositions: q.approachingThresholdPositions,
      approachingMinutes: q.approachingThresholdMinutes,
      maxWaiting: q.maxWaiting,
    };
  }

  activeServiceCount(): number {
    return this.services().filter((s) => s.isActive).length;
  }

  /** Empty number inputs come back as null or ''; the API wants null to clear a limit. */
  private num(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  save(): void {
    const f = this.form;
    if (!f) return;
    this.saving.set(true);
    this.saved.set(false);
    this.error.set(null);
    this.api
      .updateQueue(this.queueId, {
        name: f.name.trim(),
        ticketPrefix: f.ticketPrefix.trim() || 'A',
        defaultServiceMinutes: this.num(f.defaultServiceMinutes) ?? 10,
        noShowGraceSeconds: this.num(f.noShowGraceSeconds) ?? 300,
        phoneMode: f.phoneMode,
        emailMode: f.emailMode,
        askPartySize: f.askPartySize,
        maxPartySize: this.num(f.maxPartySize) ?? 20,
        askService: f.askService,
        priorityEnabled: f.priorityEnabled,
        isActive: f.isActive,
        acceptingJoins: f.acceptingJoins,
        approachingThresholdPositions: this.num(f.approachingPositions),
        approachingThresholdMinutes: this.num(f.approachingMinutes),
        maxWaiting: this.num(f.maxWaiting),
      })
      .subscribe({
        next: (q) => {
          this.saving.set(false);
          this.form = this.toForm(q);
          this.saved.set(true);
          setTimeout(() => this.saved.set(false), 2500);
        },
        error: (err) => {
          this.saving.set(false);
          this.error.set(errorText(err, 'Could not save.'));
        },
      });
  }

  // services
  private loadServices(): void {
    this.api.services(this.queueId).subscribe({ next: (s) => this.services.set(s), error: () => {} });
  }
  addService(): void {
    const name = this.newService.name.trim();
    if (!name) return;
    this.api.createService(this.queueId, { name, durationMinutes: this.num(this.newService.minutes) }).subscribe({
      next: () => {
        this.newService = { name: '', minutes: null };
        this.loadServices();
        // The first service switches on "customers pick a service" right away.
        if (this.form && !this.form.askService) {
          this.api.updateQueue(this.queueId, { askService: true }).subscribe({
            next: () => this.form && (this.form.askService = true),
            error: () => {},
          });
        }
      },
      error: (err) => this.error.set(errorText(err, 'Could not add the service.')),
    });
  }
  toggleService(s: CatalogService): void {
    this.api.updateService(s.id, { isActive: !s.isActive }).subscribe({
      next: () => this.loadServices(),
      error: (err) => this.error.set(errorText(err)),
    });
  }
  removeService(s: CatalogService): void {
    if (!confirm(`Remove "${s.name}"?`)) return;
    this.api.deleteService(s.id).subscribe({
      next: () => this.loadServices(),
      error: (err) => this.error.set(errorText(err, 'Could not remove the service. Hide it instead.')),
    });
  }

  // resources
  private loadResources(): void {
    this.api.resources(this.queueId).subscribe({ next: (r) => this.resources.set(r), error: () => {} });
  }
  addResource(): void {
    const name = this.newResource.name.trim();
    if (!name) return;
    this.api.createResource(this.queueId, { name, type: this.newResource.type }).subscribe({
      next: () => {
        this.newResource = { name: '', type: this.newResource.type };
        this.loadResources();
      },
      error: (err) => this.error.set(errorText(err, 'Could not add it.')),
    });
  }
  removeResource(r: Resource): void {
    if (!confirm(`Remove "${r.name}"?`)) return;
    this.api.deleteResource(r.id).subscribe({
      next: () => this.loadResources(),
      error: (err) => this.error.set(errorText(err)),
    });
  }

  deleteQueue(): void {
    if (!confirm('Delete this queue permanently?')) return;
    this.api.deleteQueue(this.queueId).subscribe({
      next: () => this.router.navigate(['/dashboard']),
      error: (err) => this.error.set(errorText(err, 'This queue has history and cannot be deleted. Close it instead.')),
    });
  }
}
