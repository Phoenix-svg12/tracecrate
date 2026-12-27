import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { applyDocumentLang, LANG_STORAGE_KEY, readInitialLang, translate, type Lang } from './core';
import { I18nContext, type I18nValue } from './I18nContext';

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => {
    // Resolve synchronously before the first paint to avoid an English flash on zh browsers.
    const initial = readInitialLang();
    applyDocumentLang(initial);
    return initial;
  });
  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      // Storage may be unavailable; switching still applies for this page.
    }
    applyDocumentLang(next);
  }, []);
  const value = useMemo<I18nValue>(() => ({
    lang,
    setLang,
    t: (key, vars) => translate(lang, key, vars),
  }), [lang, setLang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
