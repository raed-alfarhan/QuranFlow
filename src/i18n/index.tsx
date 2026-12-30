import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { en, type MessageKey, type Messages } from './locales/en';
import { LANG_BY_CODE, type LangCode } from './languages';
import { SURAH_NAMES_EXTRA } from './surahNames';
import type { Chapter } from '../quran/types';

const loaders: Record<LangCode, () => Promise<Messages>> = {
  en: async () => en,
  ar: () => import('./locales/ar').then((m) => m.ar),
  zh: () => import('./locales/zh').then((m) => m.zh),
  hi: () => import('./locales/hi').then((m) => m.hi),
  es: () => import('./locales/es').then((m) => m.es),
  fr: () => import('./locales/fr').then((m) => m.fr),
  id: () => import('./locales/id').then((m) => m.id),
  ur: () => import('./locales/ur').then((m) => m.ur),
  ru: () => import('./locales/ru').then((m) => m.ru),
  ja: () => import('./locales/ja').then((m) => m.ja),
};

/** Only the active language's UI font is loaded (all bundled: works offline). */
const fontLoaders: Partial<Record<LangCode, () => Promise<unknown>>> = {
  ar: () => import('@fontsource-variable/noto-sans-arabic'),
  ur: () => Promise.all([import('@fontsource/noto-nastaliq-urdu/400.css'), import('@fontsource/noto-nastaliq-urdu/700.css')]),
  hi: () => import('@fontsource-variable/noto-sans-devanagari'),
  en: () => import('@fontsource-variable/inter'),
  es: () => import('@fontsource-variable/inter'),
  fr: () => import('@fontsource-variable/inter'),
  id: () => import('@fontsource-variable/inter'),
  ru: () => import('@fontsource-variable/inter'),
  // zh / ja use the platform's CJK fonts (PingFang / Noto CJK / Hiragino), selected via <html lang>.
};

export type TFunction = (key: MessageKey, vars?: Record<string, string | number>) => string;

export interface I18n {
  lang: LangCode;
  dir: 'rtl' | 'ltr';
  t: TFunction;
  /** locale-aware integer formatting */
  num: (n: number) => string;
  /** a number that names something (a year, a hadith): digits only, without separators */
  numeral: (n: number | string) => string;
  /** a duration in words, in the plural the language needs (٥ دقائق, ١٥ دقيقة) */
  minutes: (n: number) => string;
  days: (n: number) => string;
  /** a day (YYYY-MM-DD) in words, in the Gregorian calendar */
  date: (day: string) => string;
  /** surah name in the UI language */
  surahName: (c: Chapter) => string;
  /** secondary line: transliteration for Latin-script UIs, meaning otherwise */
  surahSubtitle: (c: Chapter) => string | null;
}

const Ctx = createContext<I18n | null>(null);

function interpolate(s: string, vars?: Record<string, string | number>) {
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

export function buildI18n(lang: LangCode, messages: Messages): I18n {
  const info = LANG_BY_CODE[lang];
  const locale = info.bcp47 === 'ar' ? 'ar-SA' : info.bcp47;
  const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const mf = new Intl.NumberFormat(locale, { style: 'unit', unit: 'minute', unitDisplay: 'long' });
  const daysNf = new Intl.NumberFormat(locale, { style: 'unit', unit: 'day', unitDisplay: 'long' });
  const df = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', calendar: 'gregory' });
  const num = (n: number) => nf.format(n);
  const plainNf = new Intl.NumberFormat(locale, { useGrouping: false });
  const t: TFunction = (key, vars) => {
    const fmtVars = vars && Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, typeof v === 'number' ? num(v) : v]));
    return interpolate(messages[key] ?? en[key] ?? key, fmtVars);
  };
  const meaning = (c: Chapter): string | null => {
    if (lang === 'hi' || lang === 'ja') return SURAH_NAMES_EXTRA[lang][c.id - 1];
    return c.names[lang] ?? null;
  };
  return {
    lang,
    dir: info.dir,
    t,
    num,
    numeral: (n) => plainNf.format(Number(n)),
    minutes: (n) => mf.format(n),
    days: (n) => daysNf.format(n),
    date: (day) => {
      const [y, m, d] = day.split('-').map(Number);
      return df.format(new Date(y, m - 1, d));
    },
    surahName: (c) => {
      if (lang === 'ar' || lang === 'ur') return c.ar;
      if (info.latinScript) return c.simple;
      return meaning(c) ?? c.simple;
    },
    surahSubtitle: (c) => {
      if (lang === 'ar') return null;
      if (lang === 'ur') return meaning(c);
      if (info.latinScript) return meaning(c);
      return null;
    },
  };
}

export async function loadLanguage(lang: LangCode): Promise<I18n> {
  const [messages] = await Promise.all([loaders[lang](), fontLoaders[lang]?.().catch(() => undefined)]);
  applyDocumentLanguage(lang);
  return buildI18n(lang, messages);
}

export function applyDocumentLanguage(lang: LangCode) {
  const info = LANG_BY_CODE[lang];
  const html = document.documentElement;
  html.lang = info.bcp47;
  html.dir = info.dir;
  html.dataset.font = info.font;
}

export function I18nProvider({ lang, children, fallback }: { lang: LangCode; children: ReactNode; fallback?: ReactNode }) {
  const [state, setState] = useState<I18n | null>(null);
  useEffect(() => {
    let alive = true;
    loadLanguage(lang).then((i) => alive && setState(i));
    return () => {
      alive = false;
    };
  }, [lang]);
  const value = useMemo(() => (state && state.lang === lang ? state : state), [state, lang]);
  if (!value) return <>{fallback ?? null}</>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error('useI18n outside I18nProvider');
  return v;
}

export function useT(): TFunction {
  return useI18n().t;
}
