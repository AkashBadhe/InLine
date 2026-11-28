import { Injectable, Logger } from '@nestjs/common';
import { ChannelResult, NotifiableEntry, NotificationChannel, RenderedNotification } from '../notification-channel';

/** Logs the rendered message. Always ready. Registered only when NOTIFICATION_CONSOLE=true. */
@Injectable()
export class ConsoleChannel implements NotificationChannel {
  readonly key = 'console';
  private readonly logger = new Logger('NotifyConsole');

  isEnabled(): boolean {
    return true;
  }

  async isReady(): Promise<boolean> {
    return true;
  }

  async send(message: RenderedNotification, target: NotifiableEntry): Promise<ChannelResult> {
    this.logger.log(`[${message.type}] ${target.displayCode}: ${message.title} - ${message.body}`);
    return { ok: true };
  }
}
