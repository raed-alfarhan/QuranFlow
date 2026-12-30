import { db } from './db';
import { apiJson, htmlToText } from './api';
import type { LangCode } from '../i18n/languages';

export interface TranslationSource {
  id: number;
  name: string;
  /** true for translations published or reviewed by the King Fahd Complex */
  kfgqpc?: boolean;
}

/**
 * Curated translations of the meanings, by UI language (Quran Foundation resource ids,
 * verified against /resources/translations). The first entry is the default.
 * For Arabic, the "meanings" view shows Tafsir al-Muyassar (KFGQPC), served as a tafsir.
 */
export const TRANSLATIONS: Record<Exclude<LangCode, 'ar'>, TranslationSource[]> = {
  en: [
    { id: 20, name: 'Saheeh International' },
    { id: 85, name: 'M.A.S. Abdel Haleem' },
    { id: 84, name: 'Mufti Taqi Usmani' },
    { id: 203, name: 'Al-Hilali & Khan', kfgqpc: true },
  ],
  zh: [
    { id: 56, name: '马坚 (Ma Jian)', kfgqpc: true },
    { id: 109, name: '马仲刚 (Muhammad Makin)' },
  ],
  hi: [{ id: 122, name: 'मौलाना अज़ीज़ुल हक़ उमरी' }],
  es: [
    { id: 83, name: 'Sheikh Isa García' },
    { id: 140, name: 'Montada Islamic Foundation' },
    { id: 199, name: 'Noor International Center' },
  ],
  fr: [
    { id: 31, name: 'Muhammad Hamidullah', kfgqpc: true },
    { id: 136, name: 'Montada Islamic Foundation' },
    { id: 779, name: 'Rashid Maash' },
  ],
  id: [
    { id: 33, name: 'Kementerian Agama RI' },
    { id: 134, name: 'King Fahad Quran Complex', kfgqpc: true },
    { id: 141, name: 'The Sabiq Company' },
  ],
  ur: [
    { id: 54, name: 'مولانا محمد جوناگڑھی', kfgqpc: true },
    { id: 234, name: 'فتح محمد جالندھری' },
    { id: 97, name: 'سید ابو الاعلیٰ مودودی' },
  ],
  ru: [
    { id: 79, name: 'Абу Адель' },
    { id: 45, name: 'Эльмир Кулиев' },
    { id: 78, name: 'Министерство вакуфов Египта' },
  ],
  ja: [
    { id: 35, name: '三田了一 (Ryoichi Mita)' },
    { id: 218, name: '佐藤裕一 (Saeed Sato)' },
  ],
};

export interface TafsirSource {
  id: number;
  name: string;
}

/** Tafsir sources by language; others fall back to Arabic + English. */
export const TAFSIRS: Partial<Record<LangCode, TafsirSource[]>> & { ar: TafsirSource[]; en: TafsirSource[] } = {
  ar: [
    { id: 16, name: 'التفسير الميسر' },
    { id: 91, name: 'تفسير السعدي' },
    { id: 14, name: 'تفسير ابن كثير' },
    { id: 15, name: 'تفسير الطبري' },
    { id: 90, name: 'تفسير القرطبي' },
    { id: 94, name: 'تفسير البغوي' },
    { id: 93, name: 'التفسير الوسيط' },
  ],
  en: [
    { id: 169, name: 'Ibn Kathir (Abridged)' },
    { id: 168, name: "Ma'arif al-Qur'an" },
    { id: 817, name: 'Tazkirul Quran' },
  ],
  ur: [
    { id: 160, name: 'تفسیر ابن کثیر' },
    { id: 159, name: 'بیان القرآن' },
    { id: 157, name: 'فی ظلال القرآن' },
    { id: 818, name: 'تذکیر القرآن' },
  ],
  ru: [{ id: 170, name: 'Тафсир ас-Саади' }],
};

export function tafsirsFor(lang: LangCode): TafsirSource[] {
  const own = TAFSIRS[lang] ?? [];
  const extra = lang === 'ar' ? [] : lang === 'en' ? TAFSIRS.ar : [...TAFSIRS.en, ...TAFSIRS.ar];
  return [...own, ...extra.filter((x) => !own.some((o) => o.id === x.id))];
}

export function translationsFor(lang: LangCode): TranslationSource[] {
  return lang === 'ar' ? [] : TRANSLATIONS[lang];
}

/** Selected translation id; undefined = use the language default, null = none. */
export function effectiveTranslation(lang: LangCode, chosen: number | null | undefined): number | null {
  if (lang === 'ar') return null;
  if (chosen === null) return null;
  return chosen ?? TRANSLATIONS[lang][0].id;
}

export function translationName(id: number): string {
  for (const list of Object.values(TRANSLATIONS)) for (const s of list) if (s.id === id) return s.name;
  return `#${id}`;
}

// ---------------- download & cache (whole translation, 6236 entries) ----------------

const memory = new Map<number, string[]>();
const inflight = new Map<number, Promise<string[]>>();

export async function getDownloadedTranslation(id: number): Promise<string[] | null> {
  if (memory.has(id)) return memory.get(id)!;
  const stored = await db.get<string[]>('translation', String(id));
  if (stored && stored.length === 6236) {
    memory.set(id, stored);
    return stored;
  }
  return null;
}

export async function isTranslationDownloaded(id: number) {
  return (await db.keys('translation')).includes(String(id));
}

export function downloadTranslation(id: number): Promise<string[]> {
  let p = inflight.get(id);
  if (!p) {
    p = (async () => {
      const cached = await getDownloadedTranslation(id);
      if (cached) return cached;
      const json = await apiJson<{ translations: { resource_id: number; text: string }[] }>(`/quran/translations/${id}`);
      if (json.translations.length !== 6236) throw new Error(`Translation ${id} has ${json.translations.length} verses`);
      const texts = json.translations.map((x) => htmlToText(x.text));
      await db.set('translation', String(id), texts);
      memory.set(id, texts);
      return texts;
    })().finally(() => inflight.delete(id));
    inflight.set(id, p);
  }
  return p;
}

export async function removeTranslation(id: number) {
  memory.delete(id);
  await db.del('translation', String(id));
}

// ---------------- tafsir (per ayah, cached) ----------------

export async function getTafsir(id: number, key: string): Promise<string> {
  const cacheKey = `${id}:${key}`;
  const cached = await db.get<string>('tafsir', cacheKey);
  if (cached) return cached;
  const json = await apiJson<{ tafsir: { text: string } }>(`/tafsirs/${id}/by_ayah/${key}`);
  const text = htmlToText(json.tafsir.text);
  if (text) await db.set('tafsir', cacheKey, text);
  return text;
}

// ---------------- word meanings ----------------

export interface WordMeaning {
  /** KFGQPC token text the meaning belongs to */
  text: string;
  meaning: string;
  transliteration?: string;
}

const WBW_LANGS: Partial<Record<LangCode, string>> = { en: 'en', ur: 'ur', id: 'id', hi: 'hi' };

/**
 * Word-by-word meanings for an ayah. The API tokenises a handful of ayahs
 * differently from KFGQPC (e.g. "بعد ما" vs "بعدما"); tokens are aligned by
 * their letters so every meaning lands on the right KFGQPC word.
 */
export async function getWordMeanings(lang: LangCode, key: string, tokens: string[]): Promise<{ items: WordMeaning[]; fallback: boolean }> {
  const apiLang = WBW_LANGS[lang] ?? 'en';
  const cacheKey = `${apiLang}:${key}`;
  let raw = await db.get<{ t: string; m: string; tr?: string; l: string }[]>('wbw', cacheKey);
  if (!raw) {
    const json = await apiJson<{ verse: { words: { char_type_name: string; text_qpc_hafs: string; translation: { text: string; language_name: string }; transliteration: { text: string | null } }[] } }>(
      `/verses/by_key/${key}?words=true&language=${apiLang}&word_fields=text_qpc_hafs`,
    );
    raw = json.verse.words
      .filter((w) => w.char_type_name === 'word')
      .map((w) => ({ t: w.text_qpc_hafs, m: w.translation.text, tr: w.transliteration.text ?? undefined, l: w.translation.language_name }));
    await db.set('wbw', cacheKey, raw);
  }
  const fallback = lang !== 'en' && (apiLang === 'en' || raw.some((r) => r.l === 'english'));
  // Letter-level alignment of API words onto KFGQPC tokens.
  const strip = (s: string) => s.replace(/\s+/g, '');
  const items: WordMeaning[] = [];
  let ai = 0;
  for (const tok of tokens) {
    const target = strip(tok);
    let acc = '';
    const meanings: string[] = [];
    const translits: string[] = [];
    while (ai < raw.length && acc.length < target.length) {
      acc += strip(raw[ai].t);
      meanings.push(raw[ai].m);
      if (raw[ai].tr) translits.push(raw[ai].tr!);
      ai++;
    }
    items.push({ text: tok, meaning: meanings.join(' '), transliteration: lang !== 'ar' && translits.length ? translits.join(' ') : undefined });
  }
  return { items, fallback };
}
