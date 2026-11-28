import { Injectable, Pipe, PipeTransform, inject, signal } from '@angular/core';
import { Dictionary, TranslationKey, en } from './en';

/** Register new languages here, e.g. `hi: hi` after creating hi.ts from en.ts. */
const DICTIONARIES: Record<string, Dictionary> = { en };

const STORAGE_KEY = 'inline.locale';

@Injectable({ providedIn: 'root' })
export class I18nService {
  readonly locale = signal<string>(this.initialLocale());

  get supported(): string[] {
    return Object.keys(DICTIONARIES);
  }

  setLocale(locale: string): void {
    if (!DICTIONARIES[locale]) return;
    this.locale.set(locale);
    localStorage.setItem(STORAGE_KEY, locale);
    document.documentElement.lang = locale;
  }

  t(key: TranslationKey, params?: Record<string, string | number>): string {
    const dict = DICTIONARIES[this.locale()] ?? en;
    let text: string = dict[key] ?? en[key] ?? key;
    if (params) {
      for (const [k, v] of Object.entries(params)) text = text.split(`{${k}}`).join(String(v));
    }
    return text;
  }

  private initialLocale(): string {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && DICTIONARIES[saved]) return saved;
    const browser = (navigator.language || 'en').slice(0, 2);
    return DICTIONARIES[browser] ? browser : 'en';
  }
}

/** Usage: {{ 'join.title' | t }} or {{ 'status.ahead' | t: { n: 3 } }} */
@Pipe({ name: 't', standalone: true, pure: false })
export class TranslatePipe implements PipeTransform {
  private readonly i18n = inject(I18nService);

  transform(key: TranslationKey, params?: Record<string, string | number>): string {
    return this.i18n.t(key, params);
  }
}
