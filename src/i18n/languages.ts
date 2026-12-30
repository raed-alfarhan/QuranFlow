/**
 * Supported UI languages. To add a language:
 *   1. add an entry here,
 *   2. add src/i18n/locales/<code>.ts typed as `Messages` (the compiler lists missing keys),
 *   3. add translation choices in src/services/translations.ts (optional).
 * Nothing else in the app needs to change.
 */
export type LangCode = 'ar' | 'en' | 'zh' | 'hi' | 'es' | 'fr' | 'id' | 'ur' | 'ru' | 'ja';

export interface LanguageInfo {
  code: LangCode;
  /** name in the language itself */
  native: string;
  dir: 'rtl' | 'ltr';
  /** BCP-47 tag for <html lang> and Intl (zh-Hans / ja select correct Han glyphs) */
  bcp47: string;
  /** CSS font stack class */
  font: 'arabic' | 'urdu' | 'latin' | 'devanagari' | 'cjk-sc' | 'cjk-ja';
  /** script of surah transliterations is Latin: show them only for Latin-script UIs */
  latinScript: boolean;
}

export const LANGUAGES: LanguageInfo[] = [
  { code: 'ar', native: 'العربية', dir: 'rtl', bcp47: 'ar', font: 'arabic', latinScript: false },
  { code: 'en', native: 'English', dir: 'ltr', bcp47: 'en', font: 'latin', latinScript: true },
  { code: 'zh', native: '简体中文', dir: 'ltr', bcp47: 'zh-Hans', font: 'cjk-sc', latinScript: false },
  { code: 'hi', native: 'हिन्दी', dir: 'ltr', bcp47: 'hi', font: 'devanagari', latinScript: false },
  { code: 'es', native: 'Español', dir: 'ltr', bcp47: 'es', font: 'latin', latinScript: true },
  { code: 'fr', native: 'Français', dir: 'ltr', bcp47: 'fr', font: 'latin', latinScript: true },
  { code: 'id', native: 'Bahasa Indonesia', dir: 'ltr', bcp47: 'id', font: 'latin', latinScript: true },
  { code: 'ur', native: 'اردو', dir: 'rtl', bcp47: 'ur', font: 'urdu', latinScript: false },
  { code: 'ru', native: 'Русский', dir: 'ltr', bcp47: 'ru', font: 'latin', latinScript: false },
  { code: 'ja', native: '日本語', dir: 'ltr', bcp47: 'ja', font: 'cjk-ja', latinScript: false },
];

export const LANG_BY_CODE = Object.fromEntries(LANGUAGES.map((l) => [l.code, l])) as Record<LangCode, LanguageInfo>;

export function isLangCode(x: unknown): x is LangCode {
  return typeof x === 'string' && x in LANG_BY_CODE;
}

/** Best match for the device language, used to pre-select on first launch. */
export function detectDeviceLanguage(): LangCode {
  for (const tag of navigator.languages ?? [navigator.language]) {
    const base = tag.toLowerCase().split('-')[0];
    if (isLangCode(base)) return base;
  }
  return 'en';
}
