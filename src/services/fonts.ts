/**
 * The user's choice of Arabic fonts: one for the Quran, one for reading text (hadith, adhkar, tafsir).
 *
 * Every font is bundled with the app (offline) and loaded only when it is chosen or previewed. Simplified
 * Arabic is Microsoft's and may not be redistributed, so it is offered only where it is already installed.
 * The mushaf keeps the Madinah mushaf's lines and page breaks whatever the font: each line is measured and
 * fitted to the width (MushafPage), so another font changes the letter shapes, not the layout.
 */
export type QuranFontId = 'hafs' | 'amiriQuran' | 'scheherazade';
export type TextFontId = 'naskh' | 'amiri' | 'scheherazade' | 'lateef' | 'ruqaa' | 'kufi' | 'simplified';

export interface FontDef {
  /** CSS family name, as the font registers itself */
  family: string;
  /** shown in the picker: the name in Arabic and in Latin letters (font names are not translated) */
  label: string;
  /** a font-size multiplier, so text reads at about the same size in every font */
  scale: number;
  load?: () => Promise<unknown>;
  /** only usable when installed on the device */
  local?: boolean;
}

export const QURAN_FONTS: Record<QuranFontId, FontDef> = {
  hafs: { family: 'UthmanicHafs', label: 'مصحف المدينة · KFGQPC Hafs', scale: 1 },
  amiriQuran: { family: 'Amiri Quran', label: 'أميري قرآن · Amiri Quran', scale: 1, load: () => import('@fontsource/amiri-quran/arabic-400.css') },
  scheherazade: { family: 'Scheherazade New', label: 'شهرزاد · Scheherazade New', scale: 1.08, load: () => import('@fontsource/scheherazade-new/arabic-400.css') },
};

export const TEXT_FONTS: Record<TextFontId, FontDef> = {
  naskh: { family: 'Noto Naskh Arabic Variable', label: 'نسخ · Noto Naskh', scale: 1, load: () => import('@fontsource-variable/noto-naskh-arabic') },
  amiri: { family: 'Amiri', label: 'أميري · Amiri', scale: 1.04, load: () => Promise.all([import('@fontsource/amiri/arabic-400.css'), import('@fontsource/amiri/arabic-700.css')]) },
  scheherazade: { family: 'Scheherazade New', label: 'شهرزاد · Scheherazade New', scale: 1.12, load: () => Promise.all([import('@fontsource/scheherazade-new/arabic-400.css'), import('@fontsource/scheherazade-new/arabic-700.css')]) },
  lateef: { family: 'Lateef', label: 'لطيف · Lateef', scale: 1.3, load: () => Promise.all([import('@fontsource/lateef/arabic-400.css'), import('@fontsource/lateef/arabic-700.css')]) },
  ruqaa: { family: 'Aref Ruqaa', label: 'رقعة · Aref Ruqaa', scale: 1.02, load: () => Promise.all([import('@fontsource/aref-ruqaa/arabic-400.css'), import('@fontsource/aref-ruqaa/arabic-700.css')]) },
  kufi: { family: 'Reem Kufi Variable', label: 'كوفي · Reem Kufi', scale: 0.98, load: () => import('@fontsource-variable/reem-kufi') },
  simplified: { family: 'Simplified Arabic', label: 'Simplified Arabic', scale: 1.1, local: true },
};

const FALLBACK_TEXT = "'Noto Naskh Arabic Variable', 'Noto Sans Arabic Variable', serif";
const SAMPLE = 'بسم الله الرحمن الرحيم';

/** Whether a font is installed on the device (it changes how Arabic text measures). */
export function isInstalled(family: string): boolean {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return false;
  return ['monospace', 'serif'].some((base) => {
    ctx.font = `40px ${base}`;
    const a = ctx.measureText(SAMPLE).width;
    ctx.font = `40px "${family}", ${base}`;
    return ctx.measureText(SAMPLE).width !== a;
  });
}

const loading = new Map<string, Promise<void>>();
/** Loads a font's files and waits until the browser can draw Arabic with it. */
export function loadFont(def: FontDef): Promise<void> {
  let p = loading.get(def.family);
  if (!p) {
    p = Promise.resolve(def.load?.())
      .then(() => document.fonts.load(`32px "${def.family}"`, 'بِسۡمِ'))
      .then(() => undefined)
      .catch(() => undefined);
    loading.set(def.family, p);
  }
  return p;
}

let currentQuran: QuranFontId = 'hafs';
export const currentQuranFont = () => currentQuran;

/**
 * An end-of-ayah marker. The KFGQPC font draws the ornament around bare digits; the other Quran fonts
 * draw it for the end-of-ayah sign (U+06DD) followed by the digits.
 */
export function ayahEnd(digits: string, font: QuranFontId = currentQuran): string {
  return font === 'hafs' ? digits : `\u06DD${digits}`;
}

let latest = '';

/**
 * Puts the chosen fonts into effect (CSS variables on the root) once they can be drawn. Anything that
 * measures text (the mushaf) awaits this too. Font files load once (loadFont); when the choice changes
 * while loading, only the latest choice is applied.
 */
export async function applyFonts(quran: QuranFontId, text: TextFontId): Promise<void> {
  const key = `${quran}|${text}`;
  latest = key;
  const q = QURAN_FONTS[quran] ?? QURAN_FONTS.hafs;
  let t = TEXT_FONTS[text] ?? TEXT_FONTS.naskh;
  if (t.local && !isInstalled(t.family)) t = TEXT_FONTS.naskh;
  await Promise.all([loadFont(q), loadFont(t), t === TEXT_FONTS.naskh ? null : loadFont(TEXT_FONTS.naskh)]);
  if (latest !== key) return;
  const root = document.documentElement.style;
  root.setProperty('--quran-font', `'${q.family}', 'UthmanicHafs', serif`);
  root.setProperty('--quran-font-scale', String(q.scale));
  root.setProperty('--naskh-font', `'${t.family}', ${FALLBACK_TEXT}`);
  root.setProperty('--text-scale', String(t.scale));
  currentQuran = quran in QURAN_FONTS ? quran : 'hafs';
}
