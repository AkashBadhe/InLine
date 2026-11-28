import { Injectable, inject } from '@angular/core';
import { SwPush } from '@angular/service-worker';
import { firstValueFrom } from 'rxjs';
import { PublicApiService } from './public-api.service';

export type PushSupport =
  | 'ready' // can subscribe now
  | 'ios-install' // iPhone/iPad in a browser tab: Web Push only works after "Add to Home Screen"
  | 'denied' // the user blocked notifications for this site
  | 'unsupported'; // no service worker / Push API (old browser, dev build, plain http)

/** Web Push for a customer's queue entry (the API decides when to send). */
@Injectable({ providedIn: 'root' })
export class PushService {
  private readonly swPush = inject(SwPush);
  private readonly api = inject(PublicApiService);

  support(): PushSupport {
    const hasPushApi = typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window;
    if (this.isIos() && !this.isStandalone()) return 'ios-install';
    if (!this.swPush.isEnabled || !hasPushApi) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    return 'ready';
  }

  /** Asks for permission, subscribes this browser and registers it for the entry. */
  async enable(token: string): Promise<'on' | 'denied' | 'failed'> {
    try {
      const key = await firstValueFrom(this.api.vapidKey());
      const sub = await this.swPush.requestSubscription({ serverPublicKey: key });
      await firstValueFrom(this.api.subscribePush(token, sub.toJSON()));
      return 'on';
    } catch {
      return typeof Notification !== 'undefined' && Notification.permission === 'denied' ? 'denied' : 'failed';
    }
  }

  /** Removes the entry's subscriptions on the server; the browser subscription is kept for other entries. */
  async disable(token: string): Promise<void> {
    await firstValueFrom(this.api.unsubscribePush(token));
  }

  isIos(): boolean {
    const ua = navigator.userAgent;
    // iPadOS 13+ reports itself as Mac; touch support tells them apart
    return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  }

  isStandalone(): boolean {
    return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;
  }
}
