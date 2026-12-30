import { getMeta, loadSearchText, parseKey } from './data';
import { isArabicQuery, normalizeArabic, normalizeLatin } from './normalize';
import type { VerseKey } from './types';

export interface SearchHit {
  key: VerseKey;
  /** text shown in the result (imlaei Arabic, or the translation) */
  snippet: string;
  source: 'quran' | 'translation';
}

let normalized: { key: VerseKey; text: string; raw: string }[] | null = null;

async function arabicIndex() {
  if (!normalized) {
    const raw = await loadSearchText();
    normalized = (Object.entries(raw) as [VerseKey, string][]).map(([key, text]) => ({ key, raw: text, text: ' ' + normalizeArabic(text) + ' ' }));
  }
  return normalized;
}

/** Direct reference like "2:255", "٢:٢٥٥" or "2 255". */
export function parseReference(q: string): { surah: number; ayah?: number } | null {
  const ascii = q.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).trim();
  const m = ascii.match(/^(\d{1,3})(?:\s*[:：.\-/\s]\s*(\d{1,3}))?$/);
  if (!m) return null;
  const surah = +m[1];
  if (surah < 1 || surah > 114) return null;
  if (!m[2]) return { surah };
  const ayah = +m[2];
  if (ayah < 1 || ayah > getMeta().chapters[surah - 1].verses) return null;
  return { surah, ayah };
}

export async function searchQuran(query: string, limit = 200): Promise<{ hits: SearchHit[]; total: number }> {
  const q = normalizeArabic(query);
  if (q.length < 2) return { hits: [], total: 0 };
  const idx = await arabicIndex();
  // Whole-word matches rank before partial matches.
  const whole = ' ' + q + ' ';
  const exact: SearchHit[] = [], partial: SearchHit[] = [];
  for (const v of idx) {
    if (v.text.includes(whole)) exact.push({ key: v.key, snippet: v.raw, source: 'quran' });
    else if (v.text.includes(q)) partial.push({ key: v.key, snippet: v.raw, source: 'quran' });
  }
  const all = exact.concat(partial);
  return { hits: all.slice(0, limit), total: all.length };
}

export function searchTranslation(query: string, texts: string[], limit = 200): { hits: SearchHit[]; total: number } {
  const q = normalizeLatin(query);
  if (q.length < 2) return { hits: [], total: 0 };
  const meta = getMeta();
  const hits: SearchHit[] = [];
  let total = 0, s = 1, a = 0;
  for (let i = 0; i < texts.length; i++) {
    a++;
    if (a > meta.chapters[s - 1].verses) { s++; a = 1; }
    if (normalizeLatin(texts[i]).includes(q)) {
      total++;
      if (hits.length < limit) hits.push({ key: `${s}:${a}`, snippet: texts[i], source: 'translation' });
    }
  }
  return { hits, total };
}

export { isArabicQuery, parseKey };
