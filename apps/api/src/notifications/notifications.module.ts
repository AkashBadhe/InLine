import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NOTIFICATION_CHANNELS } from './notification-channel';
import { NotificationService } from './notification.service';
import { NotificationRepository } from './notification.repository';
import { NotificationDeliveryHandler } from './notification-delivery.handler';
import { WebPushChannel } from './channels/web-push.channel';
import { ConsoleChannel } from './channels/console.channel';

/**
 * Channels are provided through the NOTIFICATION_CHANNELS multi-provider token.
 * Adding WhatsApp or SMS is one class plus one entry here.
 */
@Global()
@Module({
  providers: [
    NotificationRepository,
    WebPushChannel,
    ConsoleChannel,
    {
      provide: NOTIFICATION_CHANNELS,
      inject: [WebPushChannel, ConsoleChannel, ConfigService],
      useFactory: (webPush: WebPushChannel, consoleChannel: ConsoleChannel, config: ConfigService) => {
        const channels = [webPush];
        if (config.get<boolean>('notifications.console')) channels.push(consoleChannel as any);
        return channels;
      },
    },
    NotificationService,
    NotificationDeliveryHandler,
  ],
  exports: [NOTIFICATION_CHANNELS, NotificationService],
})
export class NotificationsModule {}
