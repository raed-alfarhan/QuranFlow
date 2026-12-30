import { create } from 'zustand';
import { db } from '../services/db';
import { detectDeviceLanguage, isLangCode, type LangCode } from '../i18n/languages';
import { awakeMinutes } from '../services/awakeTimer';
import { QURAN_FONTS, TEXT_FONTS, type QuranFontId, type TextFontId } from '../services/fonts';

export type Theme = 'system' | 'light' | 'sepia' | 'dark';

export interface Settings {
  onboarded: boolean;
  lang: LangCode;
  theme: Theme;
  /** Quran text size, SCALE_MIN – SCALE_MAX (the mushaf page is magnified as a whole) */
  quranScale: number;
  /** text size of the Seerah book, BOOK_SCALE_MIN – BOOK_SCALE_MAX */
  bookScale: number;
  /** font of the Quran text (the mushaf keeps its lines whatever the font) */
  quranFont: QuranFontId;
  /** font of reading text: hadith, adhkar, tafsir */
  textFont: TextFontId;
  /** chosen translation resource id per UI language (null = none) */
  translation: Partial<Record<LangCode, number | null>>;
  /** chosen tafsir resource id per UI language */
  tafsir: Partial<Record<LangCode, number>>;
  reciter: string;
  speed: number;
  repeatAyah: number; // 1 = no repeat
  repeatRange: number; // 1 = once, 0 = endless
  readerMode: 'mushaf' | 'translation';
  /** recitation check: accept an ayah recited roughly right, or stop at every sure mistake */
  tasmeeMode: 'tolerant' | 'exact';
  /** in exact mode: minimum model confidence (0-1) before a deviation is reported as a mistake */
  minConfidence: number;
  keepRecordings: boolean;
  /** keep the screen on while the app is open, for so many minutes after the last touch (0 = no limit) */
  awakeOpen: boolean;
  awakeOpenMinutes: number;
  /** the same while the Quran or the adhkar are recited aloud */
  awakeAudio: boolean;
  awakeAudioMinutes: number;
}

/** Also what the tolerant check always uses. */
export const DEFAULT_CONFIDENCE = 0.7;

const DEFAULTS: Settings = {
  onboarded: false,
  lang: 'ar',
  theme: 'system',
  quranScale: 1,
  bookScale: 1,
  quranFont: 'hafs',
  textFont: 'naskh',
  translation: {},
  tafsir: {},
  reciter: 'Husary_128kbps',
  speed: 1,
  repeatAyah: 1,
  repeatRange: 1,
  readerMode: 'mushaf',
  tasmeeMode: 'tolerant',
  minConfidence: DEFAULT_CONFIDENCE,
  keepRecordings: false,
  awakeOpen: true,
  awakeOpenMinutes: 15,
  awakeAudio: true,
  awakeAudioMinutes: 0,
};

interface SettingsStore extends Settings {
  loaded: boolean;
  load: () => Promise<void>;
  set: (patch: Partial<Settings>) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

export const useSettings = create<SettingsStore>((set, get) => ({
  ...DEFAULTS,
  loaded: false,
  async load() {
    let stored: Partial<Settings> | undefined;
    try {
      stored = await db.get<Partial<Settings>>('settings', 'v1');
    } catch (e) {
      console.error(e);
    }
    const merged: Settings = { ...DEFAULTS, lang: detectDeviceLanguage(), ...stored };
    if (!isLangCode(merged.lang)) merged.lang = 'en';
    merged.quranScale = Math.min(SCALE_MAX, Math.max(SCALE_MIN, Number(merged.quranScale) || 1));
    merged.bookScale = Math.min(BOOK_SCALE_MAX, Math.max(BOOK_SCALE_MIN, Number(merged.bookScale) || 1));
    if (!(merged.quranFont in QURAN_FONTS)) merged.quranFont = 'hafs';
    if (!(merged.textFont in TEXT_FONTS)) merged.textFont = 'naskh';
    if (merged.tasmeeMode !== 'exact') merged.tasmeeMode = 'tolerant';
    merged.minConfidence = clampConfidence(merged.minConfidence);
    merged.awakeOpenMinutes = awakeMinutes(merged.awakeOpenMinutes, DEFAULTS.awakeOpenMinutes);
    merged.awakeAudioMinutes = awakeMinutes(merged.awakeAudioMinutes, DEFAULTS.awakeAudioMinutes);
    set({ ...merged, loaded: true });
  },
  set(patch) {
    set(patch);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const { loaded: _l, load: _a, set: _s, ...data } = get();
      void db.set('settings', 'v1', data);
    }, 250);
  },
}));

export const SCALE_MIN = 1;
export const SCALE_MAX = 2;
export const BOOK_SCALE_MIN = 0.8;
export const BOOK_SCALE_MAX = 1.8;

/** Range offered for the recitation check's confidence threshold (being tuned by hand). */
export const CONFIDENCE_MIN = 0.3;
export const CONFIDENCE_MAX = 0.9;
/** A threshold saved before the range changed (up to 95 %) is brought into it. */
export const clampConfidence = (c: number) => Math.min(CONFIDENCE_MAX, Math.max(CONFIDENCE_MIN, c));
