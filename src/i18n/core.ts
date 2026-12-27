import { en } from './en';
import type { TranslationKey } from './en';
import { zh } from './zh';

export type { TranslationKey } from './en';

export type Lang = 'zh' | 'en';

export const LANG_STORAGE_KEY = 'tracecrate-lang';

const dictionaries: Record<Lang, Record<TranslationKey, string>> = { zh, en };

export function normalizeLang(value: string | null | undefined): Lang | undefined {
  return value === 'zh' || value === 'en' ? value : undefined;
}

export function resolveLang(input: {
  search?: string | null;
  stored?: string | null;
  navigatorLanguage?: string | null;
}): Lang {
  const fromQuery = normalizeLang(new URLSearchParams(input.search ?? '').get('lang'));
  if (fromQuery) return fromQuery;
  const fromStorage = normalizeLang(input.stored);
  if (fromStorage) return fromStorage;
  return (input.navigatorLanguage ?? '').toLowerCase().startsWith('en') ? 'en' : 'zh';
}

export function translate(
  lang: Lang,
  key: TranslationKey,
  vars?: Record<string, string | number>,
): string {
  const template = dictionaries[lang][key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (
    vars[name] === undefined ? match : String(vars[name])
  ));
}

export function applyDocumentLang(lang: Lang): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  document.title = translate(lang, 'app.title');
}

/** Resolve the initial language synchronously and persist a valid ?lang= query value. */
export function readInitialLang(): Lang {
  if (typeof window === 'undefined') return 'zh';
  const query = normalizeLang(new URLSearchParams(window.location.search).get('lang'));
  if (query) {
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, query);
    } catch {
      // Storage may be unavailable; the query choice still applies for this page.
    }
    return query;
  }
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(LANG_STORAGE_KEY);
  } catch {
    stored = null;
  }
  return resolveLang({
    search: window.location.search,
    stored,
    navigatorLanguage: typeof navigator === 'undefined' ? '' : navigator.language,
  });
}
