import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Socket } from 'socket.io-client';
import { I18nService, TranslatePipe } from '../../../i18n/i18n.service';
import { TranslationKey } from '../../../i18n/en';
import {
  EntryStatusView,
  EntryUpdate,
  PublicApiService,
  apiErrorCode,
  myEntries,
} from '../public-api.service';
import { PushService, PushSupport } from '../push.service';

const ACTIVE = ['waiting', 'called', 'serving'];
const POLL_MS = 30_000;

@Component({
  selector: 'app-entry-status',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    <div class="cx">
      <div class="cx-wrap">
        @if (loading()) {
          <p class="cx-center cx-sub">{{ 'common.loading' | t }}</p>
        } @else if (gone()) {
          <div class="cx-card cx-center"><p>{{ (deleted() ? 'status.deleted' : 'status.notFound') | t }}</p></div>
        } @else if (loadError()) {
          <div class="cx-card cx-center">
            <p>{{ 'common.error' | t }}</p>
            <button class="cx-btn" (click)="load()">{{ 'common.retry' | t }}</button>
          </div>
        } @else if (entry(); as e) {
          <header class="cx-header">
            <div class="cx-business">{{ e.businessName }}</div>
            <h1 class="cx-title">{{ e.queueName }}</h1>
            @if (isActive()) {
              <div class="cx-live" style="margin-top:6px">
                <span class="cx-dot" [class.off]="!connected()"></span>
                {{ (connected() ? 'status.live' : 'status.offline') | t }}
              </div>
            }
          </header>

          @if (isActive() && e.queueState === 'paused') {
            <div class="cx-banner">{{ 'status.queuePaused' | t }}</div>
          } @else if (isActive() && e.queueState === 'closed') {
            <div class="cx-banner">{{ 'status.queueClosed' | t }}</div>
          }

          <div class="cx-card" [class.cx-called]="e.status === 'called'">
            <div class="cx-token-label">{{ 'status.yourToken' | t }}</div>
            <div class="cx-token">{{ e.displayCode }}</div>
            <div class="cx-state">{{ stateKey() | t }}</div>
            @if (e.status === 'called') {
              <div class="cx-state-hint">
                {{ e.resourceName ? ('status.calledAt' | t: { resource: e.resourceName }) : ('status.calledHint' | t) }}
              </div>
              @if (graceLeft(); as g) {
                <div class="cx-state-hint">{{ 'status.graceLeft' | t: { time: g } }}</div>
              }
            }
            @if (e.serviceName) {
              <div class="cx-state-hint">{{ e.serviceName }}</div>
            }
          </div>

          @if (e.status === 'waiting') {
            <div class="cx-card cx-stats">
              <div>
                <div class="cx-stat-value">{{ e.position ?? '–' }}</div>
                <div class="cx-stat-label">{{ 'status.position' | t }}</div>
              </div>
              <div>
                <div class="cx-stat-value">{{ waitText(e.etaMinutes) }}</div>
                <div class="cx-stat-label">{{ 'status.eta' | t }}</div>
              </div>
              @if (e.nowServing) {
                <div>
                  <div class="cx-stat-value">{{ e.nowServing }}</div>
                  <div class="cx-stat-label">{{ 'status.nowServing' | t }}</div>
                </div>
              }
            </div>
            <p class="cx-center cx-sub" style="margin-top:-6px;margin-bottom:16px">{{ aheadText(e.waitingAhead) }}</p>
          }

          @if (isActive()) {
            <!-- Web Push: alerts with the page closed -->
            <div class="cx-card">
              @switch (pushView()) {
                @case ('on') {
                  <p class="cx-note" style="margin-top:0">🔔 {{ 'push.on' | t }}</p>
                  <button class="cx-btn cx-btn-ghost" style="margin-top:12px" (click)="disablePush()" [disabled]="pushBusy()">{{ 'push.off' | t }}</button>
                }
                @case ('ready') {
                  <p class="cx-note" style="margin-top:0">{{ 'push.why' | t }}</p>
                  <button class="cx-btn" style="margin-top:12px" (click)="enablePush()" [disabled]="pushBusy()">
                    🔔 {{ (pushBusy() ? 'push.enabling' : 'push.enable') | t }}
                  </button>
                  @if (pushError()) {
                    <p class="cx-note" style="color:var(--cx-danger)">{{ pushError()! | t }}</p>
                  }
                }
                @case ('ios-install') {
                  <p class="cx-state" style="font-size:1rem;text-align:left">{{ 'push.iosTitle' | t }}</p>
                  <p class="cx-note">{{ 'push.iosSteps' | t }}</p>
                }
                @case ('denied') {
                  <p class="cx-note" style="margin-top:0">{{ 'push.denied' | t }}</p>
                }
              }
            </div>

            <div class="cx-card">
              <p class="cx-note" style="margin-top:0">{{ 'status.alertsOn' | t }}</p>
              @if (!soundOn()) {
                <button class="cx-btn cx-btn-ghost" style="margin-top:12px" (click)="enableSound()">🔔 {{ 'status.enableSound' | t }}</button>
              } @else {
                <p class="cx-note">🔔 {{ 'status.soundOn' | t }}</p>
              }
            </div>

            <div class="cx-card">
              <p class="cx-note" style="margin-top:0">{{ 'status.saveLink' | t }}</p>
              <div class="cx-link-row">
                <input [value]="pageUrl" readonly aria-label="link" (focus)="$any($event.target).select()" />
                <button (click)="copyLink()">{{ (copied() ? 'status.copied' : 'status.copyLink') | t }}</button>
              </div>
            </div>
          }

          @if (actionError()) {
            <div class="cx-error">{{ 'common.error' | t }}</div>
          }

          @if (e.canCancel) {
            <button class="cx-btn cx-btn-ghost" (click)="cancel()" [disabled]="busy()">{{ 'status.cancel' | t }}</button>
          }
          <button class="cx-btn cx-btn-danger" (click)="remove()" [disabled]="busy()">{{ 'status.delete' | t }}</button>
        }
      </div>
    </div>
  `,
})
export class EntryStatusComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(PublicApiService);
  private readonly i18n = inject(I18nService);
  private readonly push = inject(PushService);

  readonly pushSupport = signal<PushSupport>('unsupported');
  readonly pushOn = signal(false);
  readonly pushBusy = signal(false);
  readonly pushError = signal<TranslationKey | null>(null);
  /** What the notifications card shows; 'unsupported' hides it (in-page alerts still work). */
  readonly pushView = computed<'on' | PushSupport>(() => (this.pushOn() ? 'on' : this.pushSupport()));

  readonly loading = signal(true);
  readonly loadError = signal(false);
  readonly gone = signal(false);
  readonly deleted = signal(false);
  readonly entry = signal<EntryStatusView | null>(null);
  readonly connected = signal(false);
  readonly busy = signal(false);
  readonly actionError = signal(false);
  readonly copied = signal(false);
  readonly soundOn = signal(false);
  readonly now = signal(Date.now());

  readonly isActive = computed(() => ACTIVE.includes(this.entry()?.status ?? ''));
  readonly stateKey = computed<TranslationKey>(() => `status.${this.entry()?.status ?? 'waiting'}` as TranslationKey);
  readonly graceLeft = computed(() => {
    const deadline = this.entry()?.graceDeadlineAt;
    if (!deadline) return null;
    const s = Math.max(0, Math.floor((new Date(deadline).getTime() - this.now()) / 1000));
    if (s === 0) return null;
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  });

  readonly pageUrl = window.location.href;

  private token = '';
  private socket: Socket | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private titleTimer: ReturnType<typeof setInterval> | null = null;
  private audio: AudioContext | null = null;
  private readonly originalTitle = document.title;

  ngOnInit(): void {
    this.token = this.route.snapshot.paramMap.get('token') ?? '';
    this.pushSupport.set(this.push.support());
    this.useEntryManifest();
    this.load();
    this.tickTimer = setInterval(() => this.now.set(Date.now()), 1000);
    document.addEventListener('visibilitychange', this.onVisible);
  }

  ngOnDestroy(): void {
    this.socket?.disconnect();
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.stopTitleFlash();
    document.removeEventListener('visibilitychange', this.onVisible);
    void this.audio?.close();
    this.restoreManifest();
  }

  // ---- Web Push ----
  private originalManifest: string | null = null;

  /** "Add to Home Screen" from this page must reopen this entry (iOS only pushes to home-screen apps). */
  private useEntryManifest(): void {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link || !this.token) return;
    this.originalManifest = link.getAttribute('href');
    link.setAttribute('href', this.api.manifestUrl(this.token));
  }

  private restoreManifest(): void {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (link && this.originalManifest) link.setAttribute('href', this.originalManifest);
  }

  /** Socket updates merge into the current entry, so the flag is stored there too. */
  private setPushOn(on: boolean): void {
    this.pushOn.set(on);
    const cur = this.entry();
    if (cur) this.entry.set({ ...cur, hasPushSubscription: on });
  }

  async enablePush(): Promise<void> {
    this.pushBusy.set(true);
    this.pushError.set(null);
    const result = await this.push.enable(this.token);
    this.pushBusy.set(false);
    if (result === 'on') this.setPushOn(true);
    else if (result === 'denied') this.pushSupport.set('denied');
    else this.pushError.set('push.failed');
  }

  async disablePush(): Promise<void> {
    this.pushBusy.set(true);
    try {
      await this.push.disable(this.token);
      this.setPushOn(false);
    } catch {
      // keep showing "on"; the server still has the subscription
    } finally {
      this.pushBusy.set(false);
    }
  }

  load(): void {
    this.loadError.set(false);
    this.api.getEntry(this.token).subscribe({
      next: (e) => {
        this.apply(e);
        this.loading.set(false);
        if (ACTIVE.includes(e.status)) this.startLive();
      },
      error: (err) => {
        this.loading.set(false);
        if (apiErrorCode(err) === 'NOT_FOUND') this.markGone(false);
        else this.loadError.set(true);
      },
    });
  }

  /** Socket.IO for instant updates, plus a slow poll so a missed event is corrected. */
  private startLive(): void {
    if (this.socket) return;
    const socket = this.api.connectEntry(this.token);
    this.socket = socket;
    socket.on('connect', () => {
      this.connected.set(true);
      this.refresh(); // catch up on anything missed while disconnected
    });
    socket.on('disconnect', () => this.connected.set(false));
    socket.on('connect_error', (err) => {
      this.connected.set(false);
      if (err?.message === 'unauthorized') socket.disconnect(); // token no longer valid; polling decides
    });
    socket.on('entry:update', (u: EntryUpdate) => {
      if (u.status === 'deleted') return this.markGone(true);
      const cur = this.entry();
      if (cur) this.apply({ ...cur, ...u, canCancel: u.status === 'waiting' || u.status === 'called' });
    });
    this.pollTimer = setInterval(() => this.refresh(), POLL_MS);
  }

  private stopLive(): void {
    this.socket?.disconnect();
    this.socket = null;
    this.connected.set(false);
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  private refresh(): void {
    this.api.getEntry(this.token).subscribe({
      next: (e) => this.apply(e),
      error: (err) => {
        if (apiErrorCode(err) === 'NOT_FOUND') this.markGone(true);
      },
    });
  }

  private readonly onVisible = () => {
    if (document.visibilityState === 'visible' && this.isActive()) {
      this.refresh();
      this.stopTitleFlash();
    }
  };

  private apply(next: EntryStatusView): void {
    const prev = this.entry();
    this.entry.set(next);
    // live updates omit hasPushSubscription; only full reads change it
    if (typeof next.hasPushSubscription === 'boolean') this.pushOn.set(next.hasPushSubscription);
    if (next.locale && next.locale !== this.i18n.locale()) this.i18n.setLocale(next.locale);
    if (next.status === 'called' && prev && prev.status !== 'called') this.alertCalled();
    if (next.status !== 'called') this.stopTitleFlash();
    if (!ACTIVE.includes(next.status)) this.stopLive();
  }

  private markGone(deleted: boolean): void {
    this.stopLive();
    this.stopTitleFlash();
    myEntries.clearToken(this.token);
    this.deleted.set(deleted);
    this.gone.set(true);
    this.entry.set(null);
  }

  // ---- in-page alerts (work while this page is open) ----
  enableSound(): void {
    // Browsers only allow audio after a user gesture; this tap unlocks it.
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      this.audio = new Ctx();
      void this.audio.resume();
      this.beep(0.05);
      this.soundOn.set(true);
    } catch {
      this.soundOn.set(false);
    }
  }

  private alertCalled(): void {
    navigator.vibrate?.([400, 200, 400, 200, 400]);
    if (this.audio) {
      this.beep(0);
      this.beep(0.45);
      this.beep(0.9);
    }
    this.startTitleFlash();
  }

  private beep(at: number): void {
    if (!this.audio) return;
    const osc = this.audio.createOscillator();
    const gain = this.audio.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.25;
    osc.connect(gain).connect(this.audio.destination);
    const t = this.audio.currentTime + at;
    osc.start(t);
    osc.stop(t + 0.25);
  }

  private startTitleFlash(): void {
    this.stopTitleFlash();
    const alertTitle = `🔔 ${this.i18n.t('status.called')}`;
    let on = false;
    this.titleTimer = setInterval(() => {
      on = !on;
      document.title = on ? alertTitle : this.originalTitle;
    }, 1000);
  }

  private stopTitleFlash(): void {
    if (this.titleTimer) clearInterval(this.titleTimer);
    this.titleTimer = null;
    document.title = this.originalTitle;
  }

  // ---- actions ----
  cancel(): void {
    if (!confirm(this.i18n.t('status.cancelConfirm'))) return;
    this.busy.set(true);
    this.actionError.set(false);
    this.api.cancel(this.token).subscribe({
      next: () => {
        this.busy.set(false);
        this.refresh();
      },
      error: () => {
        this.busy.set(false);
        this.actionError.set(true);
      },
    });
  }

  remove(): void {
    if (!confirm(this.i18n.t('status.deleteConfirm'))) return;
    this.busy.set(true);
    this.actionError.set(false);
    this.api.remove(this.token).subscribe({
      next: () => {
        this.busy.set(false);
        this.markGone(true);
      },
      error: () => {
        this.busy.set(false);
        this.actionError.set(true);
      },
    });
  }

  copyLink(): void {
    navigator.clipboard?.writeText(this.pageUrl).then(() => {
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    });
  }

  waitText(min: number | null): string {
    if (min === null || min === undefined) return '–';
    if (min < 1) return this.i18n.t('common.lessThanMinute');
    return this.i18n.t('common.minutes', { n: Math.round(min) });
  }

  aheadText(n: number | null): string {
    if (n === null || n === undefined) return '';
    if (n <= 0) return this.i18n.t('status.aheadNone');
    if (n === 1) return this.i18n.t('status.aheadOne');
    return this.i18n.t('status.ahead', { n });
  }
}
