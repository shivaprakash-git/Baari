import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import type { Lang } from '@shared/types';
import { en, type Dictionary, type I18nKey } from './en';

const LANG_STORAGE_KEY = 'baari:lang';

let cachedHi: Dictionary | null = null;
let pendingHi: Promise<Dictionary> | null = null;

export function loadHiDictionary(): Promise<Dictionary> {
  if (cachedHi) return Promise.resolve(cachedHi);
  if (!pendingHi) {
    pendingHi = import('./hi').then((mod) => {
      cachedHi = mod.hi;
      return mod.hi;
    });
  }
  return pendingHi;
}

export function detectInitialLang(): Lang {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
      if (saved === 'hi' || saved === 'en') return saved;
    } catch {
      /* ignore storage errors */
    }
    if (navigator.language?.toLowerCase().startsWith('hi')) {
      return 'hi';
    }
  }
  return 'en';
}

interface I18nContextValue {
  lang: Lang;
  setLang: (next: Lang) => void;
  toggleLang: () => void;
  t: (key: I18nKey) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(detectInitialLang);
  const [hiDict, setHiDict] = useState<Dictionary | null>(cachedHi);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('lang', lang);
    }
  }, [lang]);

  useEffect(() => {
    if (lang === 'hi' && !hiDict) {
      let active = true;
      void loadHiDictionary().then((loaded) => {
        if (active) setHiDict(loaded);
      });
      return () => {
        active = false;
      };
    }
    return undefined;
  }, [lang, hiDict]);

  const setLang = useCallback((next: Lang) => {
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      /* ignore storage errors */
    }
    if (next === 'hi' && !cachedHi) {
      void loadHiDictionary().then((loaded) => {
        setHiDict(loaded);
        setLangState('hi');
      });
      return;
    }
    setLangState(next);
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === 'en' ? 'hi' : 'en');
  }, [lang, setLang]);

  const t = useCallback(
    (key: I18nKey): string => {
      if (lang === 'hi' && hiDict) return hiDict[key];
      return en[key];
    },
    [lang, hiDict]
  );

  const value = useMemo(
    () => ({ lang, setLang, toggleLang, t }),
    [lang, setLang, toggleLang, t]
  );

  return createElement(I18nContext.Provider, { value }, children);
}

export function useT(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useT must be used inside <I18nProvider>');
  }
  return ctx;
}
