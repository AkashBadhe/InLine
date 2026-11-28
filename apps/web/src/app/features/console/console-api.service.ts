import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { io, Socket } from 'socket.io-client';
import { environment } from '../../../environments/environment';

export interface Branch {
  id: string;
  name: string;
  address?: string | null;
  phone?: string | null;
  isActive: boolean;
}

export type PhoneMode = 'hidden' | 'optional' | 'required';

export interface QueueConfig {
  id: string;
  branchId: string;
  name: string;
  slug: string;
  ticketPrefix: string;
  isActive: boolean;
  acceptingJoins: boolean;
  askService: boolean;
  askPartySize: boolean;
  maxPartySize: number;
  phoneMode: PhoneMode;
  emailMode: 'hidden' | 'optional';
  defaultServiceMinutes: number;
  noShowGraceSeconds: number;
  approachingThresholdPositions: number | null;
  approachingThresholdMinutes: number | null;
  priorityEnabled: boolean;
  maxWaiting: number | null;
}

export type QueueInput = Partial<Omit<QueueConfig, 'id' | 'slug'>> & { slug?: string };

export interface CatalogService {
  id: string;
  name: string;
  durationMinutes: number | null;
  sortOrder: number;
  isActive: boolean;
}

export interface Resource {
  id: string;
  name: string;
  type: 'counter' | 'table' | 'provider';
  capacity?: number;
  isActive: boolean;
}

export interface QueueSnapshot {
  queue: { id: string; name: string; acceptingJoins: boolean; isActive: boolean; displayPrefix: string };
  waiting: Array<{
    id: string;
    displayCode: string;
    name: string | null;
    phone: string | null;
    partySize: number;
    serviceName: string | null;
    priority: number;
    position: number;
    etaMinutes: number | null;
    joinedAt: string;
    hasPush: boolean;
  }>;
  called: Array<{
    id: string;
    displayCode: string;
    name: string | null;
    resourceName: string | null;
    calledAt: string;
    noShowDeadlineAt: string | null;
    callCount: number;
  }>;
  serving: Array<{ id: string; displayCode: string; name: string | null; resourceName: string | null; startedAt: string | null }>;
  resources: Array<{ id: string; name: string; type: string; isActive: boolean; busyWith: string | null }>;
  stats: {
    waitingCount: number;
    servedToday: number;
    avgWaitTodayMin: number | null;
    avgServiceTodayMin: number | null;
    activeResources: number;
  };
}

export interface HistoryEntry {
  id: string;
  displayCode: string;
  name: string | null;
  phone: string | null;
  status: string;
  joinedAt: string;
  completedAt?: string | null;
  cancelledAt?: string | null;
  noShowAt?: string | null;
}

export interface AddCustomerInput {
  name: string;
  phone?: string;
  email?: string;
  serviceId?: string;
  partySize?: number;
  priority?: number;
  notes?: string;
}

export type EntryAction = 'recall' | 'skip' | 'start' | 'serve' | 'cancel' | 'restore';

interface Envelope<T> {
  success: boolean;
  data: T;
}

/** Thin client for the authenticated staff API. Responses are unwrapped from { success, data }. */
@Injectable({ providedIn: 'root' })
export class ConsoleApiService {
  private readonly http = inject(HttpClient);
  private readonly api = environment.apiUrl;

  private get<T>(path: string, params?: Record<string, string>): Observable<T> {
    return this.http.get<Envelope<T>>(`${this.api}${path}`, { params }).pipe(map((r) => r.data));
  }
  private post<T>(path: string, body: unknown = {}): Observable<T> {
    return this.http.post<Envelope<T>>(`${this.api}${path}`, body).pipe(map((r) => r.data));
  }
  private patch<T>(path: string, body: unknown): Observable<T> {
    return this.http.patch<Envelope<T>>(`${this.api}${path}`, body).pipe(map((r) => r.data));
  }
  private del<T>(path: string): Observable<T> {
    return this.http.delete<Envelope<T>>(`${this.api}${path}`).pipe(map((r) => r.data));
  }

  // branches
  branches(): Observable<Branch[]> {
    return this.get('/branches');
  }
  createBranch(body: { name: string; address?: string; phone?: string }): Observable<Branch> {
    return this.post('/branches', body);
  }

  // queues
  queues(): Observable<QueueConfig[]> {
    return this.get('/queues');
  }
  queue(id: string): Observable<QueueConfig> {
    return this.get(`/queues/${id}`);
  }
  createQueue(body: QueueInput & { branchId: string; name: string }): Observable<QueueConfig> {
    return this.post('/queues', body);
  }
  updateQueue(id: string, body: QueueInput): Observable<QueueConfig> {
    return this.patch(`/queues/${id}`, body);
  }
  deleteQueue(id: string): Observable<unknown> {
    return this.del(`/queues/${id}`);
  }
  joinLink(id: string): Observable<{ url: string }> {
    return this.get(`/queues/${id}/link`);
  }
  /** QR image needs the auth header, so it is fetched as a blob and shown via an object URL. */
  qrBlob(id: string, size = 512): Observable<Blob> {
    return this.http.get(`${this.api}/queues/${id}/qr`, { params: { format: 'png', size: String(size) }, responseType: 'blob' });
  }

  // services and resources
  services(queueId: string): Observable<CatalogService[]> {
    return this.get(`/queues/${queueId}/services`);
  }
  createService(queueId: string, body: { name: string; durationMinutes?: number | null }): Observable<CatalogService> {
    return this.post(`/queues/${queueId}/services`, body);
  }
  updateService(id: string, body: Partial<CatalogService>): Observable<CatalogService> {
    return this.patch(`/services/${id}`, body);
  }
  deleteService(id: string): Observable<unknown> {
    return this.del(`/services/${id}`);
  }
  resources(queueId: string): Observable<Resource[]> {
    return this.get(`/queues/${queueId}/resources`);
  }
  createResource(queueId: string, body: { name: string; type: Resource['type'] }): Observable<Resource> {
    return this.post(`/queues/${queueId}/resources`, body);
  }
  setResourceAvailability(id: string, isActive: boolean): Observable<Resource> {
    return this.patch(`/resources/${id}/availability`, { isActive });
  }
  deleteResource(id: string): Observable<unknown> {
    return this.del(`/resources/${id}`);
  }

  // live operations
  live(queueId: string): Observable<QueueSnapshot> {
    return this.get(`/queues/${queueId}/live`);
  }
  /** Today's finished entries (served, cancelled, skipped, no-show), newest first. */
  history(queueId: string, status: string, limit = 50): Observable<{ items: HistoryEntry[]; total: number }> {
    return this.get(`/queues/${queueId}/entries`, { status, limit: String(limit) });
  }
  addCustomer(queueId: string, body: AddCustomerInput): Observable<{ entryUrl: string; position: number; possibleDuplicate?: boolean }> {
    return this.post(`/queues/${queueId}/entries`, body);
  }
  callNext(queueId: string, resourceId?: string): Observable<unknown> {
    return this.post(`/queues/${queueId}/call-next`, resourceId ? { resourceId } : {});
  }
  act(entryId: string, action: EntryAction, body: Record<string, unknown> = {}): Observable<unknown> {
    return this.post(`/entries/${entryId}/${action}`, body);
  }
  deleteEntry(entryId: string): Observable<unknown> {
    return this.del(`/entries/${entryId}`);
  }

  /** Staff socket on /ws. The server disconnects it when the access token expires. */
  connect(accessToken: string): Socket {
    const origin = this.api.startsWith('http') ? new URL(this.api).origin : window.location.origin;
    return io(`${origin}/ws`, { auth: { accessToken }, transports: ['websocket', 'polling'], withCredentials: true });
  }
}

/** Human-readable message from an API error envelope. */
export function errorText(err: any, fallback = 'Something went wrong. Please try again.'): string {
  if (err?.status === 0) return 'Cannot reach the server. Check your connection.';
  const msg = err?.error?.message;
  if (Array.isArray(msg)) return msg.join(', ');
  return typeof msg === 'string' && msg ? msg : fallback;
}
