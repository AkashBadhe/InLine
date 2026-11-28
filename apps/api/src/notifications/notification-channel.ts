import { NotificationType } from './notification.entity';

export const NOTIFICATION_CHANNELS = 'NOTIFICATION_CHANNELS';

/** What a channel needs to know about the customer to deliver a message. */
export interface NotifiableEntry {
  id: string;
  tenantId: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  locale: string;
  displayCode: string;
}

export interface RenderedNotification {
  type: NotificationType;
  title: string;
  body: string;
  url: string;
  locale: string;
}

export type ChannelResult =
  | { ok: true }
  | { ok: false; retryable: boolean; reason: string; goneTargets?: string[] };

/**
 * A delivery channel. Adding WhatsApp or SMS later is one new class plus one provider
 * entry; the engine, jobs and dispatcher do not change.
 */
export interface NotificationChannel {
  readonly key: string;
  isEnabled(): boolean;
  isReady(entry: NotifiableEntry): Promise<boolean>;
  send(message: RenderedNotification, target: NotifiableEntry): Promise<ChannelResult>;
}

export const NOTIFICATION_TYPES: NotificationType[] = ['joined', 'approaching', 'ready'];
