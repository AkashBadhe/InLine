import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Tenant } from './tenant.entity';
import { NotificationSetting } from './notification-setting.entity';
import { TenantRepository } from './tenant.repository';
import { UpdateTenantDto, UpdateNotificationSettingsDto } from './dto/tenant.dto';
import { badRequest, ErrorCodes, notFound } from '../common/error-codes';
import { InjectTenantRepo } from '../common/tenancy/provide-tenant-repo';
import { TenantScopedRepository } from '../common/tenancy/tenant-scoped.repository';
import { assertLocale, assertTimezone } from '../common/util/input-validation';
import { normalizePhone } from '../common/util/phone';
import { NOTIFICATION_CHANNELS, NOTIFICATION_TYPES, NotificationChannel } from '../notifications/notification-channel';

@Injectable()
export class TenantService {
  constructor(
    private readonly tenants: TenantRepository,
    private readonly config: ConfigService,
    @InjectTenantRepo(NotificationSetting) private readonly settings: TenantScopedRepository<NotificationSetting>,
    @Optional() @Inject(NOTIFICATION_CHANNELS) private readonly channels: NotificationChannel[] = [],
  ) {}

  private view(t: Tenant) {
    return {
      id: t.id,
      name: t.name,
      slug: t.slug,
      timezone: t.timezone,
      defaultLocale: t.defaultLocale,
      contactEmail: t.contactEmail,
      contactPhone: t.contactPhone,
    };
  }

  async get(tenantId: string) {
    const t = await this.tenants.getById(tenantId);
    if (!t) throw notFound();
    return this.view(t);
  }

  async update(tenantId: string, dto: UpdateTenantDto) {
    const patch: Partial<Tenant> = {};
    if (dto.name !== undefined) patch.name = dto.name;
    if (dto.timezone !== undefined) {
      assertTimezone(dto.timezone);
      patch.timezone = dto.timezone;
    }
    if (dto.defaultLocale !== undefined) {
      assertLocale(dto.defaultLocale, this.config.get<string[]>('i18n.supportedLocales'));
      patch.defaultLocale = dto.defaultLocale;
    }
    if (dto.contactEmail !== undefined) patch.contactEmail = dto.contactEmail;
    if (dto.contactPhone !== undefined) {
      const p = dto.contactPhone === null || dto.contactPhone === '' ? null : normalizePhone(dto.contactPhone, this.config.get<string>('i18n.defaultPhoneCountryCode'));
      if (dto.contactPhone && !p) throw badRequest(ErrorCodes.PHONE_INVALID, 'Invalid phone number');
      patch.contactPhone = p;
    }
    if (Object.keys(patch).length) await this.tenants.update(tenantId, patch);
    return this.get(tenantId);
  }

  async getNotificationSettings(tenantId: string) {
    const s = await this.settings.findOne(tenantId);
    if (!s) throw notFound();
    return { enabledTypes: s.enabledTypes, enabledChannels: s.enabledChannels };
  }

  async putNotificationSettings(tenantId: string, dto: UpdateNotificationSettingsDto) {
    for (const t of dto.enabledTypes) {
      if (!NOTIFICATION_TYPES.includes(t as any)) throw badRequest(ErrorCodes.VALIDATION, `Unknown notification type`);
    }
    const known = new Set((this.channels ?? []).map((c) => c.key));
    for (const c of dto.enabledChannels) {
      if (!known.has(c)) throw badRequest(ErrorCodes.CHANNEL_UNKNOWN, 'Unknown notification channel');
    }
    const s = await this.settings.findOne(tenantId);
    if (!s) throw notFound();
    s.enabledTypes = [...new Set(dto.enabledTypes)];
    s.enabledChannels = [...new Set(dto.enabledChannels)];
    await this.settings.save(tenantId, s);
    return this.getNotificationSettings(tenantId);
  }
}
