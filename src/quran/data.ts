import type { AyahRef, Chapter, PageData, QuranMeta, VerseKey, Word } from './types';

const BASE = import.meta.env.BASE_URL + 'quran/';

let meta: QuranMeta | null = null;
let metaPromise: Promise<QuranMeta> | null = null;
/** cumulative verse counts: ordinalBase[s] = number of verses before surah s */
let ordinalBase: number[] = [];

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(BASE + path);
  if (!res.ok) throw new Error(`Failed to load ${path}: ${res.status}`);
  return res.json() as Promise<T>;
}

export function loadMeta(): Promise<QuranMeta> {
  if (!metaPromise) {
    metaPromise = getJson<QuranMeta>('meta.json').then((m) => {
      if (m.chapters.length !== 114 || m.pages.length !== 604) throw new Error('Corrupt Quran metadata');
      ordinalBase = [0, 0];
      for (const c of m.chapters) ordinalBase[c.id + 1] = ordinalBase[c.id] + c.verses;
      meta = m;
      return m;
    }).then(async (m) => {
      const p1 = await loadPage(1);
      basmala = p1.lines.flatMap((l) => (l.type === 'ayah' ? l.words : [])).filter((w) => w.k === '1:1' && !w.e).map((w) => w.t).join(' ');
      if (!basmala) throw new Error('Corrupt page 1');
      return m;
    });
    metaPromise.catch(() => (metaPromise = null));
  }
  return metaPromise;
}

/** Synchronous access once loadMeta() resolved (the app shell waits for it). */
export function getMeta(): QuranMeta {
  if (!meta) throw new Error('Quran metadata not loaded');
  return meta;
}

export function chapter(id: number): Chapter {
  return getMeta().chapters[id - 1];
}

export const TOTAL_PAGES = 604;

const pageCache = new Map<number, Promise<PageData>>();
const pageData = new Map<number, PageData>();

export function loadPage(page: number): Promise<PageData> {
  if (page < 1 || page > TOTAL_PAGES) return Promise.reject(new Error(`Invalid page ${page}`));
  let p = pageCache.get(page);
  if (!p) {
    p = getJson<PageData>(`pages/${String(page).padStart(3, '0')}.json`).then((d) => {
      pageData.set(page, d);
      return d;
    });
    p.catch(() => pageCache.delete(page));
    pageCache.set(page, p);
  }
  return p;
}

export function getLoadedPage(page: number): PageData | undefined {
  return pageData.get(page);
}

export function parseKey(key: string): AyahRef {
  const [s, a] = key.split(':').map(Number);
  return { surah: s, ayah: a };
}

export function makeKey(surah: number, ayah: number): VerseKey {
  return `${surah}:${ayah}`;
}

/** 1-based position of an ayah in the whole mushaf (1..6236). */
export function ordinal(surah: number, ayah: number): number {
  return ordinalBase[surah] + ayah;
}

export function fromOrdinal(n: number): AyahRef {
  let lo = 1, hi = 114;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ordinalBase[mid] < n) lo = mid; else hi = mid - 1;
  }
  return { surah: lo, ayah: n - ordinalBase[lo] };
}

export function isValidAyah(surah: number, ayah: number): boolean {
  return surah >= 1 && surah <= 114 && ayah >= 1 && ayah <= chapter(surah).verses;
}

/** Page on which an ayah is printed (Madinah mushaf: ayahs never cross pages). */
export function pageOf(surah: number, ayah: number): number {
  const target = ordinal(surah, ayah);
  const pages = getMeta().pages;
  let lo = 0, hi = pages.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const { surah: s, ayah: a } = parseKey(pages[mid]);
    if (ordinal(s, a) <= target) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}

export function juzOfPage(page: number): number {
  const juz = getMeta().juz;
  let j = 1;
  for (const x of juz) if (x.page <= page) j = x.n;
  return j;
}

/** Surahs whose text appears on the page (first one is the page's running title). */
export function surahsOnPage(page: number): number[] {
  return getMeta().chapters.filter((c) => c.pages[0] <= page && c.pages[1] >= page).map((c) => c.id);
}

/** All word tokens of one ayah, including its end-of-ayah number token. */
export async function ayahWords(surah: number, ayah: number): Promise<Word[]> {
  const page = await loadPage(pageOf(surah, ayah));
  const key = makeKey(surah, ayah);
  const out: Word[] = [];
  for (const line of page.lines) if (line.type === 'ayah') for (const w of line.words) if (w.k === key) out.push(w);
  return out;
}

/** Exact Uthmani text of an ayah (without the ayah-number token). */
export async function ayahText(surah: number, ayah: number, withNumber = false): Promise<string> {
  const words = await ayahWords(surah, ayah);
  return words.filter((w) => withNumber || !w.e).map((w) => w.t).join(' ');
}

/** Load all ayahs of a range (pages fetched in parallel). */
export async function rangeWords(surah: number, from: number, to: number): Promise<{ ayah: number; words: Word[] }[]> {
  const pages = new Set<number>();
  for (let a = from; a <= to; a++) pages.add(pageOf(surah, a));
  await Promise.all([...pages].map(loadPage));
  return Promise.all(Array.from({ length: to - from + 1 }, async (_, i) => ({ ayah: from + i, words: await ayahWords(surah, from + i) })));
}

let searchIndex: Promise<Record<VerseKey, string>> | null = null;
export function loadSearchText(): Promise<Record<VerseKey, string>> {
  if (!searchIndex) {
    searchIndex = getJson<Record<VerseKey, string>>('search.json');
    searchIndex.catch(() => (searchIndex = null));
  }
  return searchIndex;
}

let basmala = '';
/**
 * The basmala exactly as printed (the KFGQPC tokens of 1:1). Never retype Quran text:
 * the KFGQPC encoding is not in Unicode canonical order (shadda precedes the vowel),
 * so a hand-typed or NFC-normalised copy would differ from the authoritative text.
 */
export function getBasmala(): string {
  return basmala;
}
