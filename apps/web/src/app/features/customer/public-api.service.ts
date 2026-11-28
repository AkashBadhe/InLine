import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { io, Socket } from 'socket.io-client';
import { environment } from '../../../environments/environment';

export type QueueState = 'open' | 'paused' | 'closed';
export type EntryStatus =
  | 'waiting'
  | 'called'
  | 'serving'
  | 'served'
  | 'cancelled'
  | 'skipped'
  | 'no_show'
  | 'deleted';

export interface PublicQueue {
  name: string;
  businessName: string;
  branchName: string;
  state: QueueState;
  askService: boolean;
  askPartySize: boolean;
  maxPartySize: number;
  phoneMode: 'hidden' | 'optional' | 'required';
  emailMode: 'hidden' | 'optional';
  defaultLocale: string;
  services: Array<{ id: string; name: string }>;
  waitingCount: number;
  estimatedWaitMinutes: number | null;
  nowServing: string | null;
}

export interface JoinRequest {
  name: string;
  phone?: string;
  email?: string;
  serviceId?: string;
  partySize?: number;
  locale?: string;
  clientRequestId?: string;
}

export interface JoinResult {
  entryToken: string;
  entryUrl: string;
  displayCode: string;
  status: EntryStatus;
  position: number;
  etaMinutes: number | null;
}

export interface EntryStatusView {
  displayCode: string;
  status: EntryStatus;
  name: string | null;
  queueName: string;
  businessName: string;
  serviceName: string | null;
  resourceName: string | null;
  position: number | null;
  waitingAhead: number | null;
  etaMinutes: number | null;
  estimatedStartAt: string | null;
  nowServing: string | null;
  calledAt: string | null;
  graceDeadlineAt: string | null;
  locale: string | null;
  hasPushSubscription: boolean;
  canCancel: boolean;
  queueState: QueueState;
}

/** Live update pushed by the API over Socket.IO (a subset of EntryStatusView). */
export type EntryUpdate = Partial<EntryStatusView> & { status: EntryStatus };

interface Envelope<T> {
  success: boolean;
  data: T;
}

/** Error code from the API's error envelope ({ success:false, data:{ code } }), if present. */
export function apiErrorCode(err: unknown): string | null {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 0) return 'NETWORK';
    return err.error?.data?.code ?? (err.status === 404 ? 'NOT_FOUND' : null);
  }
  return null;
}

export function apiErrorMessage(err: unknown): string | null {
  return err instanceof HttpErrorResponse ? (err.error?.message ?? null) : null;
}

@Injectable({ providedIn: 'root' })
export class PublicApiService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/public`;

  getQueue(slug: string): Observable<PublicQueue> {
    return this.http
      .get<Envelope<PublicQueue>>(`${this.base}/queues/${encodeURIComponent(slug)}`)
      .pipe(map((r) => r.data));
  }

  join(slug: string, body: JoinRequest): Observable<JoinResult> {
    return this.http
      .post<Envelope<JoinResult>>(`${this.base}/queues/${encodeURIComponent(slug)}/entries`, body)
      .pipe(map((r) => r.data));
  }

  getEntry(token: string): Observable<EntryStatusView> {
    return this.http
      .get<Envelope<EntryStatusView>>(`${this.base}/entries/${encodeURIComponent(token)}`)
      .pipe(map((r) => r.data));
  }

  cancel(token: string): Observable<unknown> {
    return this.http.post(`${this.base}/entries/${encodeURIComponent(token)}/cancel`, {});
  }

  remove(token: string): Observable<unknown> {
    return this.http.delete(`${this.base}/entries/${encodeURIComponent(token)}`);
  }

  /** VAPID public key for Web Push; 404 PUSH_DISABLED when the server has no keys. */
  vapidKey(): Observable<string> {
    return this.http.get<Envelope<{ publicKey: string }>>(`${this.base}/vapid-key`).pipe(map((r) => r.data.publicKey));
  }

  subscribePush(token: string, sub: PushSubscriptionJSON): Observable<unknown> {
    return this.http.put(`${this.base}/entries/${encodeURIComponent(token)}/push-subscription`, {
      endpoint: sub.endpoint,
      keys: { p256dh: sub.keys?.['p256dh'], auth: sub.keys?.['auth'] },
    });
  }

  unsubscribePush(token: string): Observable<unknown> {
    return this.http.delete(`${this.base}/entries/${encodeURIComponent(token)}/push-subscription`);
  }

  /** Per-entry manifest so "Add to Home Screen" opens this entry's page. */
  manifestUrl(token: string): string {
    return `${this.base}/entries/${encodeURIComponent(token)}/manifest.webmanifest`;
  }

  /** Socket.IO connection to the /ws namespace, authenticated by the entry token. */
  connectEntry(token: string): Socket {
    const origin = environment.apiUrl.startsWith('http')
      ? new URL(environment.apiUrl).origin
      : window.location.origin;
    return io(`${origin}/ws`, {
      auth: { entryToken: token },
      transports: ['websocket', 'polling'],
      withCredentials: true,
    });
  }
}

/** Remembers which entry this browser holds per queue, so a returning customer is not joined twice. */
export const myEntries = {
  key: (slug: string) => `inline.entry.${slug}`,
  get(slug: string): { token: string; displayCode: string } | null {
    try {
      return JSON.parse(localStorage.getItem(this.key(slug)) ?? 'null');
    } catch {
      return null;
    }
  },
  set(slug: string, value: { token: string; displayCode: string }): void {
    localStorage.setItem(this.key(slug), JSON.stringify(value));
  },
  clearToken(token: string): void {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith('inline.entry.') && localStorage.getItem(k)?.includes(token)) localStorage.removeItem(k);
    }
  },
};
