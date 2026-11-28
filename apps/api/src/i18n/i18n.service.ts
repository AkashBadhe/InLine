import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';

type Dict = Record<string, string>;

/**
 * Server-side texts (notifications). Locale files live in i18n/locales/<code>.json.
 * Adding a language = a JSON file + the code in SUPPORTED_LOCALES.
 */
@Injectable()
export class I18nService {
  private readonly dicts = new Map<string, Dict>();
  private readonly defaultLocale: string;

  constructor(config: ConfigService) {
    this.defaultLocale = config.get<string>('i18n.defaultLocale') ?? 'en';
    const dir = join(__dirname, 'locales');
    if (existsSync(dir)) {
      for (const f of readdirSync(dir)) {
        if (f.endsWith('.json')) this.dicts.set(f.slice(0, -5), JSON.parse(readFileSync(join(dir, f), 'utf8')));
      }
    }
  }

  t(locale: string, key: string, params: Record<string, string | number> = {}): string {
    const raw = this.dicts.get(locale)?.[key] ?? this.dicts.get('en')?.[key] ?? this.dicts.get(this.defaultLocale)?.[key] ?? key;
    return raw.replace(/\{\{(\w+)\}\}/g, (_m, name) => String(params[name] ?? ''));
  }

  locales(): string[] {
    return [...this.dicts.keys()];
  }
}
