import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LoggerModule } from 'nestjs-pino';
import configuration from './config/configuration';
import { validateEnv } from './config/env.validation';
import { buildTypeOrmOptions } from './database/typeorm.config';
import { buildPinoHttp } from './common/logger.config';
import { CommonModule } from './common/common.module';
import { TenancyModule } from './common/tenancy/tenancy.module';
import { AppThrottlerGuard } from './common/guards/app-throttler.guard';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { RolesGuard } from './auth/guards/roles.guard';
import { AuthModule } from './auth/auth.module';
import { TenantModule } from './tenant/tenant.module';
import { UserModule } from './user/user.module';
import { BranchModule } from './branch/branch.module';
import { HealthModule } from './health/health.module';
import { RealtimeBusModule } from './realtime/realtime-bus.module';
import { RealtimeModule } from './realtime/realtime.module';
import { I18nModule } from './i18n/i18n.module';
import { JobsModule } from './jobs/jobs.module';
import { NotificationsModule } from './notifications/notifications.module';
import { QueueModule } from './queue/queue.module';
import { EntriesModule } from './entries/entries.module';
import { PublicModule } from './public/public.module';
import { AnalyticsModule } from './analytics/analytics.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validate: validateEnv,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      envFilePath: ['.env', '../../.env'],
    }),

    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        ...buildTypeOrmOptions({
          url: config.get<string>('database.url'),
          schema: config.get<string>('database.schema'),
          ssl: config.get<boolean>('database.ssl'),
          sslCa: config.get<string>('database.sslCa'),
          poolMax: config.get<number>('database.poolMax'),
          logging: config.get<boolean>('database.logging'),
        }),
      }),
    }),

    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => [
        {
          ttl: config.get<number>('security.rateLimitTtl') * 1000,
          limit: config.get<number>('security.rateLimitMax'),
        },
      ],
    }),

    LoggerModule.forRoot({
      pinoHttp: buildPinoHttp(process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'test', process.env.LOG_LEVEL || 'info'),
    }),

    CommonModule,
    TenancyModule,
    RealtimeBusModule,
    I18nModule,
    JobsModule,
    NotificationsModule,
    AuthModule,
    TenantModule,
    UserModule,
    BranchModule,
    QueueModule,
    EntriesModule,
    PublicModule,
    RealtimeModule,
    AnalyticsModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
