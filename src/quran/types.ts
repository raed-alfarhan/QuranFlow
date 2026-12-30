/** A verse key "surah:ayah", e.g. "2:255". */
export type VerseKey = `${number}:${number}`;

export interface Word {
  /** verse key */
  k: VerseKey;
  /** 1-based token position inside the ayah (KFGQPC tokenisation) */
  p: number;
  /** exact KFGQPC Uthmanic Hafs text of the token */
  t: string;
  /** set on the ayah-number token at the end of every ayah */
  e?: 1;
}

export type PageLine =
  | { n: number; type: 'surah'; surah: number }
  | { n: number; type: 'basmala'; surah: number }
  | { n: number; type: 'ayah'; words: Word[] };

export interface PageVerseInfo {
  k: VerseKey;
  juz: number;
  hizb: number;
  rub: number;
  sajdah?: 1;
}

export interface PageData {
  page: number;
  juz: number;
  hizb: number;
  rub: number;
  first: VerseKey;
  last: VerseKey;
  verses: PageVerseInfo[];
  lines: PageLine[];
}

export interface Chapter {
  id: number;
  ar: string;
  simple: string;
  place: 'makkah' | 'madinah';
  verses: number;
  pages: [number, number];
  names: Record<string, string | null>;
}

export interface QuranMeta {
  version: number;
  source: { text: string; layout: string };
  totals: { pages: number; verses: number };
  chapters: Chapter[];
  juz: { n: number; first: VerseKey; page: number }[];
  rub: { n: number; hizb: number; first: VerseKey; page: number }[];
  sajdahs: VerseKey[];
  /** first verse key of every page (index 0 = page 1) */
  pages: VerseKey[];
  pagesSha256: string;
}

export interface AyahRef {
  surah: number;
  ayah: number;
}

export interface AyahRange {
  surah: number;
  from: number;
  to: number;
}
