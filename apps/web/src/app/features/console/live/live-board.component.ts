import { Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Socket } from 'socket.io-client';
import { AuthService } from '../../../core/services/auth.service';
import {
  CatalogService,
  ConsoleApiService,
  EntryAction,
  HistoryEntry,
  QueueConfig,
  QueueSnapshot,
  errorText,
} from '../console-api.service';

const POLL_MS = 30_000;

/**
 * Live waiting board for one queue.
 * Socket.IO pushes a fresh snapshot after every change; a slow poll covers missed events.
 * State transitions mirror apps/api/src/engine/state-machine.ts:
 *   waiting -> call | cancel;  called -> recall | start | serve | skip | cancel (no-show is automatic);
 *   serving -> serve;  skipped / no_show -> restore.
 */
@Component({
  selector: 'app-live-board',
  standalone: true,
  imports: [FormsModule, RouterLink],
  template: `
    <div class="ds-page-head">
      <div>
        <a class="ds-crumb" routerLink="/dashboard">← Queues</a>
        <h1>{{ config()?.name || snap()?.queue?.name || 'Queue' }}</h1>
        <p class="ds-sub">
          <span class="ds-live-dot" [class.off]="!connected()"></span>
          {{ connected() ? 'Live' : 'Reconnecting…' }}
          @if (snap(); as s) {
            · {{ !s.queue.isActive ? 'Closed' : s.queue.acceptingJoins ? 'Taking customers' : 'Paused (not taking new customers)' }}
          }
        </p>
      </div>
      <span style="flex:1"></span>
      @if (snap(); as s) {
        @if (s.queue.isActive) {
          <button class="ds-btn" (click)="toggleJoins(s)" [disabled]="busy()">{{ s.queue.acceptingJoins ? 'Pause joining' : 'Resume joining' }}</button>
        }
      }
      @if (canManage()) {
        <a class="ds-btn" [routerLink]="['/dashboard/queues', queueId, 'settings']">Settings</a>
      }
      <button class="ds-btn" (click)="openAdd()">+ Add customer</button>
    </div>

    @if (error()) {
      <div class="ds-error">{{ error() }} <button class="ds-btn-link ds-btn" (click)="error.set(null)">Dismiss</button></div>
    }

    @if (snap(); as s) {
      <div class="ds-stats">
        <div class="ds-stat"><div class="ds-stat-v">{{ s.stats.waitingCount }}</div><div class="ds-stat-l">Waiting</div></div>
        <div class="ds-stat"><div class="ds-stat-v">{{ s.stats.servedToday }}</div><div class="ds-stat-l">Served today</div></div>
        <div class="ds-stat"><div class="ds-stat-v">{{ mins(s.stats.avgWaitTodayMin) }}</div><div class="ds-stat-l">Avg wait today</div></div>
        <div class="ds-stat"><div class="ds-stat-v">{{ mins(s.stats.avgServiceTodayMin) }}</div><div class="ds-stat-l">Avg service today</div></div>
      </div>

      <div class="ds-board" [class.ds-board-single]="!s.resources.length">
        <div class="ds-grid">
          <!-- call next -->
          <div class="ds-card" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
            <button class="ds-btn ds-btn-primary ds-btn-lg" (click)="callNext()" [disabled]="busy() || !s.waiting.length">
              📣 Call next
            </button>
            @if (activeResources().length > 1) {
              <select [(ngModel)]="resourceId" class="ds-btn" aria-label="Counter">
                <option value="">Any {{ resourceLabel() }}</option>
                @for (r of activeResources(); track r.id) {
                  <option [value]="r.id">{{ r.name }}{{ r.busyWith ? ' (busy: ' + r.busyWith + ')' : '' }}</option>
                }
              </select>
            }
            <span class="ds-muted" style="font-size:0.9rem">
              @if (s.waiting.length) {
                Next up: <strong>{{ s.waiting[0].displayCode }}</strong> {{ s.waiting[0].name }}
              } @else {
                Nobody is waiting.
              }
            </span>
          </div>

          <!-- Rows: [code] [name / chips] [time + main action + ⋯ menu]. Rare and destructive
               actions live in the ⋯ menu, so a row is two short lines. -->

          <!-- called -->
          @if (s.called.length) {
            <div class="ds-card ds-list">
              <h2>Called <span class="ds-count">{{ s.called.length }}</span></h2>
              @for (e of s.called; track e.id) {
                <div class="ds-entry ds-entry-actions">
                  <span class="ds-code">{{ e.displayCode }}</span>
                  <div class="ds-who">
                    <div class="ds-who-name">{{ e.name || 'Guest' }}</div>
                    <div class="ds-chips">
                      @if (e.resourceName) { <span class="ds-chip">{{ e.resourceName }}</span> }
                      @if (e.callCount > 1) { <span class="ds-chip">Called {{ e.callCount }}×</span> }
                      @if (graceLeft(e.noShowDeadlineAt); as g) { <span class="ds-chip ds-chip-warn" title="Marked no-show when this reaches 0">⏱ {{ g }}</span> }
                    </div>
                  </div>
                  <div class="ds-side">
                    <span class="ds-time" [title]="'Called ' + clock(e.calledAt)">{{ since(e.calledAt) }}</span>
                    <div class="ds-menu-wrap">
                      <button class="ds-kebab" (click)="toggleMenu(e.id)" [attr.aria-expanded]="menuFor() === e.id" aria-label="More actions">⋯</button>
                      @if (menuFor() === e.id) {
                        <div class="ds-menu" role="menu">
                          <button role="menuitem" (click)="menuAct(e.id, 'recall')">
                            Call again<small>Announce {{ e.displayCode }} once more and restart the timer</small>
                          </button>
                          <button role="menuitem" (click)="menuAct(e.id, 'skip')">
                            Skip<small>Move aside; you can restore them later</small>
                          </button>
                          <button role="menuitem" class="danger" (click)="askConfirm('cancel', e)">
                            Cancel ticket<small>Remove from the queue for good</small>
                          </button>
                        </div>
                      }
                    </div>
                  </div>
                  <div class="ds-actions">
                    <button class="ds-btn ds-btn-sm ds-btn-primary" (click)="act(e.id, 'start')" [disabled]="busy()">Start</button>
                    <button class="ds-btn ds-btn-sm" (click)="act(e.id, 'serve')" [disabled]="busy()">Served</button>
                  </div>
                </div>
              }
            </div>
          }

          <!-- serving -->
          @if (s.serving.length) {
            <div class="ds-card ds-list">
              <h2>Being served <span class="ds-count">{{ s.serving.length }}</span></h2>
              @for (e of s.serving; track e.id) {
                <div class="ds-entry">
                  <span class="ds-code">{{ e.displayCode }}</span>
                  <div class="ds-who">
                    <div class="ds-who-name">{{ e.name || 'Guest' }}</div>
                    @if (e.resourceName) {
                      <div class="ds-chips"><span class="ds-chip">{{ e.resourceName }}</span></div>
                    }
                  </div>
                  <div class="ds-side">
                    <span class="ds-time" [title]="'Started ' + clock(e.startedAt)">{{ since(e.startedAt) }}</span>
                    <button class="ds-btn ds-btn-sm ds-btn-primary" (click)="act(e.id, 'serve')" [disabled]="busy()">Done</button>
                  </div>
                </div>
              }
            </div>
          }

          <!-- waiting -->
          <div class="ds-card ds-list">
            <h2>Waiting <span class="ds-count">{{ s.waiting.length }}</span></h2>
            @for (e of s.waiting; track e.id) {
              <div class="ds-entry">
                <span class="ds-code">{{ e.displayCode }}</span>
                <div class="ds-who">
                  <div class="ds-who-name">{{ e.name || 'Guest' }}</div>
                  <div class="ds-chips">
                    <span class="ds-chip ds-chip-strong" title="Position in the queue">#{{ e.position }}</span>
                    <span class="ds-chip" title="Estimated wait">~{{ mins(e.etaMinutes) }}</span>
                    @if (e.priority > 0) { <span class="ds-chip ds-chip-warn">Priority</span> }
                    @if (e.partySize > 1) { <span class="ds-chip">👥 {{ e.partySize }}</span> }
                    @if (e.serviceName) { <span class="ds-chip">{{ e.serviceName }}</span> }
                    @if (e.phone) { <span class="ds-chip" title="Mobile number">📱 {{ e.phone }}</span> }
                  </div>
                </div>
                <div class="ds-side">
                  <span class="ds-time" [title]="'Joined ' + clock(e.joinedAt)">{{ since(e.joinedAt) }}</span>
                  <div class="ds-menu-wrap">
                    <button class="ds-kebab" (click)="toggleMenu(e.id)" [attr.aria-expanded]="menuFor() === e.id" aria-label="More actions">⋯</button>
                    @if (menuFor() === e.id) {
                      <div class="ds-menu" role="menu">
                        <button role="menuitem" (click)="askConfirm('cancel', e)">
                          Cancel ticket<small>They leave the queue; history is kept for reports</small>
                        </button>
                        <hr />
                        <button role="menuitem" class="danger" (click)="askConfirm('delete', e)">
                          Delete customer details<small>Erase name and contact details for good</small>
                        </button>
                      </div>
                    }
                  </div>
                </div>
              </div>
            } @empty {
              <div class="ds-empty">
                The queue is empty.
                <button class="ds-btn-link ds-btn" (click)="sharing.set(true)">Show the QR code</button>
                so customers can join.
              </div>
            }
          </div>

          <!-- missed -->
          @if (missed().length) {
            <div class="ds-card ds-list">
              <h2>Skipped / no-show today <span class="ds-count">{{ missed().length }}</span></h2>
              @for (e of missed(); track e.id) {
                <div class="ds-entry">
                  <span class="ds-code">{{ e.displayCode }}</span>
                  <div class="ds-who">
                    <div class="ds-who-name">{{ e.name || 'Guest' }}</div>
                    <div class="ds-chips">
                      <span class="ds-chip" [class.ds-chip-off]="e.status === 'no_show'">{{ e.status === 'no_show' ? 'No-show' : 'Skipped' }}</span>
                    </div>
                  </div>
                  <div class="ds-side">
                    <span class="ds-time" [title]="'Joined ' + clock(e.joinedAt)">{{ since(e.joinedAt) }}</span>
                    <button class="ds-btn ds-btn-sm" (click)="act(e.id, 'restore', { placement: 'original' })" [disabled]="busy()" title="Put back at their original place">Restore</button>
                    <div class="ds-menu-wrap">
                      <button class="ds-kebab" (click)="toggleMenu(e.id)" [attr.aria-expanded]="menuFor() === e.id" aria-label="More actions">⋯</button>
                      @if (menuFor() === e.id) {
                        <div class="ds-menu" role="menu">
                          <button role="menuitem" (click)="menuAct(e.id, 'restore', { placement: 'end' })">
                            Restore at the end<small>Back in the queue behind everyone waiting</small>
                          </button>
                        </div>
                      }
                    </div>
                  </div>
                </div>
              }
            </div>
          }
        </div>

        <!-- side: counters / tables / staff -->
        <div class="ds-grid">
          @if (s.resources.length) {
            <div class="ds-card">
              <h2>{{ resourceLabel(true) }}</h2>
              @for (r of s.resources; track r.id) {
                <div class="ds-row">
                  <div class="ds-who">
                    <div class="ds-who-name">{{ r.name }}</div>
                    <div class="ds-who-meta">{{ !r.isActive ? 'On break' : r.busyWith ? 'With ' + r.busyWith : 'Free' }}</div>
                  </div>
                  <button class="ds-btn ds-btn-sm" (click)="toggleResource(r.id, !r.isActive)" [disabled]="busy()">
                    {{ r.isActive ? 'Set on break' : 'Back' }}
                  </button>
                </div>
              }
            </div>
          }
        </div>
      </div>
    } @else if (!error()) {
      <p class="ds-muted">Loading…</p>
    }

    <!-- confirm cancel / delete -->
    @if (confirming(); as c) {
      <div class="ds-modal-back" (click)="confirming.set(null)">
        <div class="ds-modal ds-confirm" (click)="$event.stopPropagation()" role="alertdialog" aria-modal="true">
          @if (c.kind === 'cancel') {
            <h2>Cancel {{ c.code }}?</h2>
            <p><strong>{{ c.name || 'This customer' }}</strong> leaves the queue and their page shows “Your token was cancelled”.</p>
            <p class="ds-muted">The visit stays in today’s history and reports. This cannot be undone.</p>
          } @else {
            <h2>Delete {{ c.code }}’s details?</h2>
            <p>The name, phone number and email of <strong>{{ c.name || 'this customer' }}</strong> are erased for good, and the ticket is cancelled.</p>
            <p class="ds-muted">Use this when a customer asks you to remove their data. Report totals are kept.</p>
          }
          <div class="ds-modal-foot">
            <button class="ds-btn" (click)="confirming.set(null)">Keep</button>
            <button class="ds-btn ds-btn-solid-danger" (click)="confirmed()" [disabled]="busy()">
              {{ c.kind === 'cancel' ? 'Cancel ticket' : 'Delete details' }}
            </button>
          </div>
        </div>
      </div>
    }

    <!-- floating "show QR" button: always reachable, wherever the list is scrolled -->
    @if (snap()) {
      <button class="ds-fab" (click)="sharing.set(true)" title="Show the join QR code" aria-label="Show the join QR code">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" />
          <rect x="3" y="14" width="7" height="7" rx="1" /><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3" />
        </svg>
        <span>QR</span>
      </button>
    }

    <!-- share pop-up -->
    @if (sharing()) {
      <div class="ds-modal-back" (click)="sharing.set(false)">
        <div class="ds-modal ds-share" (click)="$event.stopPropagation()" role="dialog" aria-label="Join this queue">
          <h2>Customers join here</h2>
          <p class="ds-muted" style="margin:-8px 0 12px;font-size:0.9rem">{{ config()?.name || snap()?.queue?.name }}: scan with a phone camera, or share the link.</p>
          @if (qrUrl()) {
            <img class="ds-qr ds-qr-lg" [src]="qrUrl()" alt="Queue QR code" />
          } @else {
            <p class="ds-muted">Loading QR code…</p>
          }
          <div class="ds-link-box">
            <input [value]="joinUrl()" readonly (focus)="$any($event.target).select()" aria-label="Join link" />
            <button class="ds-btn ds-btn-sm" (click)="copy(joinUrl())">{{ copied() ? 'Copied' : 'Copy' }}</button>
          </div>
          <div class="ds-modal-foot">
            <a class="ds-btn" [href]="joinUrl()" target="_blank" rel="noopener">Open</a>
            @if (qrUrl()) {
              <a class="ds-btn" [href]="qrUrl()" [download]="'queue-qr.png'">Download</a>
            }
            <button class="ds-btn ds-btn-primary" (click)="sharing.set(false)">Close</button>
          </div>
        </div>
      </div>
    }

    <!-- add customer -->
    @if (adding()) {
      <div class="ds-modal-back" (click)="closeAdd()">
        <div class="ds-modal" (click)="$event.stopPropagation()">
          @if (added(); as a) {
            <h2>Added {{ a.code }}</h2>
            <p class="ds-muted">Position {{ a.position }}. Give the customer this link (or let them scan it) to follow their turn:</p>
            <div class="ds-link-box" style="margin-bottom:12px">
              <input [value]="a.url" readonly (focus)="$any($event.target).select()" aria-label="Customer link" />
              <button class="ds-btn ds-btn-sm" (click)="copy(a.url)">{{ copied() ? 'Copied' : 'Copy' }}</button>
            </div>
            @if (a.duplicate) {
              <div class="ds-ok" style="background:#fef3c7;color:#92400e">Someone with this phone number is already waiting.</div>
            }
            <div class="ds-modal-foot">
              <button class="ds-btn" (click)="openAdd()">Add another</button>
              <button class="ds-btn ds-btn-primary" (click)="closeAdd()">Done</button>
            </div>
          } @else {
            <form (ngSubmit)="addCustomer()">
              <h2>Add customer</h2>
              @if (addError()) {
                <div class="ds-error">{{ addError() }}</div>
              }
              <div class="ds-field">
                <label>Name</label>
                <input name="name" [(ngModel)]="addForm.name" required maxlength="200" autofocus />
              </div>
              @if (config()?.phoneMode !== 'hidden') {
                <div class="ds-field">
                  <label>Mobile number {{ config()?.phoneMode === 'required' ? '' : '(optional)' }}</label>
                  <input name="phone" type="tel" [(ngModel)]="addForm.phone" maxlength="40" />
                </div>
              }
              <div class="ds-inline">
                @if (config()?.askPartySize) {
                  <div class="ds-field">
                    <label>People</label>
                    <input name="party" type="number" min="1" [max]="config()?.maxPartySize || 100" [(ngModel)]="addForm.partySize" />
                  </div>
                }
                @if (services().length) {
                  <div class="ds-field">
                    <label>Service</label>
                    <select name="svc" [(ngModel)]="addForm.serviceId">
                      <option value="">{{ config()?.askService ? 'Choose…' : '—' }}</option>
                      @for (sv of services(); track sv.id) {
                        <option [value]="sv.id">{{ sv.name }}</option>
                      }
                    </select>
                  </div>
                }
              </div>
              @if (config()?.priorityEnabled) {
                <label class="ds-check"><input type="checkbox" name="prio" [(ngModel)]="addForm.priority" /> Priority (serve before others)</label>
              }
              <div class="ds-field">
                <label>Note (staff only, optional)</label>
                <input name="notes" [(ngModel)]="addForm.notes" maxlength="500" />
              </div>
              <div class="ds-modal-foot">
                <button type="button" class="ds-btn" (click)="closeAdd()">Cancel</button>
                <button type="submit" class="ds-btn ds-btn-primary" [disabled]="busy() || !addForm.name.trim()">Add to queue</button>
              </div>
            </form>
          }
        </div>
      </div>
    }
  `,
})
export class LiveBoardComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ConsoleApiService);
  private readonly auth = inject(AuthService);

  readonly snap = signal<QueueSnapshot | null>(null);
  readonly config = signal<QueueConfig | null>(null);
  readonly services = signal<CatalogService[]>([]);
  readonly missed = signal<HistoryEntry[]>([]);
  readonly connected = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly joinUrl = signal('');
  readonly qrUrl = signal<string | null>(null);
  readonly copied = signal(false);
  readonly now = signal(Date.now());

  readonly sharing = signal(false);
  readonly adding = signal(false);
  readonly addError = signal<string | null>(null);
  readonly added = signal<{ code: string; url: string; position: number; duplicate: boolean } | null>(null);
  addForm = this.blankAdd();

  readonly activeResources = computed(() => (this.snap()?.resources ?? []).filter((r) => r.isActive));
  resourceId = '';

  queueId = '';
  private socket: Socket | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;

  ngOnInit(): void {
    this.queueId = this.route.snapshot.paramMap.get('id') ?? '';
    this.refresh();
    this.api.queue(this.queueId).subscribe({ next: (q) => this.config.set(q), error: () => {} });
    this.api.services(this.queueId).subscribe({ next: (s) => this.services.set(s.filter((x) => x.isActive)), error: () => {} });
    this.api.joinLink(this.queueId).subscribe({ next: (l) => this.joinUrl.set(l.url), error: () => {} });
    this.api.qrBlob(this.queueId).subscribe({ next: (b) => this.qrUrl.set(URL.createObjectURL(b)), error: () => {} });
    this.connectSocket();
    this.pollTimer = setInterval(() => this.refresh(), POLL_MS);
    this.tickTimer = setInterval(() => this.now.set(Date.now()), 1000);
  }

  ngOnDestroy(): void {
    this.socket?.disconnect();
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
    const qr = this.qrUrl();
    if (qr) URL.revokeObjectURL(qr);
  }

  canManage(): boolean {
    return ['owner', 'manager'].includes(this.auth.currentUser?.role ?? 'owner');
  }

  // ---- live data ----
  private refresh(): void {
    this.api.live(this.queueId).subscribe({
      next: (s) => this.snap.set(s),
      error: (err) => this.error.set(errorText(err, 'Could not load the queue.')),
    });
    this.loadMissed();
  }

  private loadMissed(): void {
    this.api.history(this.queueId, 'skipped,no_show', 20).subscribe({
      next: (r) => {
        const today = new Date().toDateString();
        this.missed.set((r.items ?? []).filter((e) => new Date(e.joinedAt).toDateString() === today));
      },
      error: () => {},
    });
  }

  private connectSocket(): void {
    const token = this.auth.accessToken;
    if (!token) return;
    const socket = this.api.connect(token);
    this.socket = socket;
    socket.on('connect', () => {
      this.connected.set(true);
      socket.emit('queue:subscribe', { queueId: this.queueId }, (ack: { ok: boolean }) => {
        if (!ack?.ok) this.connected.set(false);
      });
      this.refresh();
    });
    socket.on('queue:snapshot', (s: QueueSnapshot) => {
      const before = this.snap();
      this.snap.set(s);
      // a skipped / no-show entry left the active lists: refresh the "missed" list
      const activeBefore = before ? before.called.length + before.serving.length : 0;
      if (activeBefore > s.called.length + s.serving.length || this.missed().length) this.loadMissed();
    });
    socket.on('disconnect', (reason) => {
      this.connected.set(false);
      // The server drops the socket when the access token expires: refresh it and reconnect.
      if (reason === 'io server disconnect') this.reconnectWithFreshToken();
    });
    socket.on('connect_error', () => {
      this.connected.set(false);
      this.reconnectWithFreshToken();
    });
  }

  private reconnecting = false;
  private reconnectWithFreshToken(): void {
    if (this.reconnecting || !this.socket) return;
    this.reconnecting = true;
    this.auth.refreshToken().subscribe((r) => {
      this.reconnecting = false;
      if (!r?.accessToken || !this.socket) return;
      this.socket.auth = { accessToken: r.accessToken };
      if (!this.socket.connected) this.socket.connect();
    });
  }

  // ---- actions ----
  private run(obs: ReturnType<ConsoleApiService['act']>, after?: () => void): void {
    this.busy.set(true);
    this.error.set(null);
    obs.subscribe({
      next: () => {
        this.busy.set(false);
        after?.();
        if (!this.connected()) this.refresh(); // socket would have pushed it
      },
      error: (err) => {
        this.busy.set(false);
        this.error.set(errorText(err));
        this.refresh();
      },
    });
  }

  callNext(): void {
    this.run(this.api.callNext(this.queueId, this.resourceId || undefined));
  }

  act(id: string, action: EntryAction, body: Record<string, unknown> = {}): void {
    this.run(this.api.act(id, action, body), action === 'restore' ? () => this.loadMissed() : undefined);
  }

  // ---- row menu + confirmation ----
  readonly menuFor = signal<string | null>(null);
  readonly confirming = signal<{ kind: 'cancel' | 'delete'; id: string; code: string; name: string | null } | null>(null);

  toggleMenu(id: string): void {
    this.menuFor.update((cur) => (cur === id ? null : id));
  }

  menuAct(id: string, action: EntryAction, body: Record<string, unknown> = {}): void {
    this.menuFor.set(null);
    this.act(id, action, body);
  }

  askConfirm(kind: 'cancel' | 'delete', e: { id: string; displayCode: string; name: string | null }): void {
    this.menuFor.set(null);
    this.confirming.set({ kind, id: e.id, code: e.displayCode, name: e.name });
  }

  confirmed(): void {
    const c = this.confirming();
    if (!c) return;
    this.confirming.set(null);
    if (c.kind === 'cancel') this.act(c.id, 'cancel');
    else this.run(this.api.deleteEntry(c.id));
  }

  /** Close an open ⋯ menu on any click outside it. */
  @HostListener('document:click', ['$event'])
  onDocClick(ev: MouseEvent): void {
    if (!this.menuFor()) return;
    const target = ev.target as Element | null;
    if (!target?.closest('.ds-menu-wrap')) this.menuFor.set(null);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.menuFor.set(null);
    this.confirming.set(null);
    this.sharing.set(false);
  }

  toggleJoins(s: QueueSnapshot): void {
    this.run(this.api.updateQueue(this.queueId, { acceptingJoins: !s.queue.acceptingJoins }), () => this.refresh());
  }

  toggleResource(id: string, isActive: boolean): void {
    this.run(this.api.setResourceAvailability(id, isActive));
  }

  // ---- add customer ----
  openAdd(): void {
    this.addForm = this.blankAdd();
    this.added.set(null);
    this.addError.set(null);
    this.adding.set(true);
  }

  closeAdd(): void {
    this.adding.set(false);
    this.added.set(null);
  }

  addCustomer(): void {
    const f = this.addForm;
    if (!f.name.trim()) return;
    if (this.config()?.phoneMode === 'required' && !f.phone.trim()) {
      this.addError.set('A mobile number is required for this queue.');
      return;
    }
    if (this.config()?.askService && this.services().length && !f.serviceId) {
      this.addError.set('Please choose a service.');
      return;
    }
    this.busy.set(true);
    this.addError.set(null);
    this.api
      .addCustomer(this.queueId, {
        name: f.name.trim(),
        phone: f.phone.trim() || undefined,
        partySize: this.config()?.askPartySize ? Number(f.partySize) || 1 : undefined,
        serviceId: f.serviceId || undefined,
        priority: f.priority ? 1 : undefined,
        notes: f.notes.trim() || undefined,
      })
      .subscribe({
        next: (r: any) => {
          this.busy.set(false);
          this.added.set({
            code: r.entry?.displayCode ?? '',
            url: r.entryUrl,
            position: r.position,
            duplicate: !!r.possibleDuplicate,
          });
          if (!this.connected()) this.refresh();
        },
        error: (err) => {
          this.busy.set(false);
          this.addError.set(errorText(err, 'Could not add the customer.'));
        },
      });
  }

  private blankAdd() {
    return { name: '', phone: '', partySize: 1, serviceId: '', priority: false, notes: '' };
  }

  // ---- helpers ----
  copy(text: string): void {
    if (!text) return;
    navigator.clipboard?.writeText(text).then(() => {
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1500);
    });
  }

  resourceLabel(plural = false): string {
    const type = this.snap()?.resources[0]?.type ?? 'counter';
    const label = type === 'table' ? 'table' : type === 'provider' ? 'staff member' : 'counter';
    if (!plural) return label;
    return type === 'table' ? 'Tables' : type === 'provider' ? 'Staff' : 'Counters';
  }

  mins(v: number | null | undefined): string {
    if (v === null || v === undefined) return '–';
    return v < 1 ? '<1 min' : `${Math.round(v)} min`;
  }

  /** Compact elapsed time for the row corner: "now", "4m", "1h 5m". */
  since(iso: string | null): string {
    if (!iso) return '';
    const m = Math.max(0, Math.floor((this.now() - new Date(iso).getTime()) / 60_000));
    if (m < 1) return 'now';
    if (m < 60) return `${m}m`;
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  }

  /** Wall-clock time for the tooltip, e.g. "10:42 AM". */
  clock(iso: string | null): string {
    return iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  }

  ago(iso: string | null): string {
    if (!iso) return '';
    const s = Math.max(0, Math.floor((this.now() - new Date(iso).getTime()) / 1000));
    if (s < 60) return 'just now';
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} min ago`;
    return `${Math.floor(m / 60)} h ${m % 60} min ago`;
  }

  graceLeft(deadline: string | null): string | null {
    if (!deadline) return null;
    const s = Math.floor((new Date(deadline).getTime() - this.now()) / 1000);
    if (s <= 0) return null;
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
}
