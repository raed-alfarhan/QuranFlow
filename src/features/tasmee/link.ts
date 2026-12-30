/**
 * The recitation check runs in the reader, on the mushaf page itself: every way into it (the ayah
 * menu, the reader's microphone, the recitation tab, a memorisation plan) is a link to the reader
 * with the range to recite.
 */
import { chapter, pageOf } from '../../quran/data';

export interface Range { surah: number; from: number; to: number }

/** Max ayahs per check: keeps live alignment fast and sessions focused. */
export const MAX_AYAHS = 40;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The reader, on the range's first page, checking that range. */
export function recitePath(r: Range, planId?: string): string {
  return `/read/${pageOf(r.surah, r.from)}?tasmee=${r.surah}:${r.from}-${r.to}${planId ? `&plan=${encodeURIComponent(planId)}` : ''}`;
}

/** The range of a reader link (`2:7-11`), kept within the surah and MAX_AYAHS; null when there is none. */
export function parseRange(v: string | null): Range | null {
  const m = v?.match(/^(\d+):(\d+)-(\d+)$/);
  if (!m) return null;
  const surah = clamp(Number(m[1]), 1, 114);
  const verses = chapter(surah).verses;
  const from = clamp(Number(m[2]), 1, verses);
  const to = clamp(Number(m[3]), from, Math.min(verses, from + MAX_AYAHS - 1));
  return { surah, from, to };
}

/** From an ayah to the last ayah of its surah on the same mushaf page. */
export function restOfPage(surah: number, ayah: number): Range {
  const page = pageOf(surah, ayah);
  const verses = chapter(surah).verses;
  let to = ayah;
  while (to < verses && to - ayah + 1 < MAX_AYAHS && pageOf(surah, to + 1) === page) to++;
  return { surah, from: ayah, to };
}

/**
 * Where the next check starts once one has ended, correct up to ayah `goodTo` (null: nothing right):
 * after the last ayah recited correctly. The rest of the range when it was not finished; once it was,
 * the rest of the page that follows (the next surah after the last ayah of one).
 */
export function nextRange(r: Range, goodTo: number | null): Range {
  if (goodTo === null || goodTo < r.from) return r;
  if (goodTo < r.to) return { surah: r.surah, from: goodTo + 1, to: r.to };
  if (goodTo < chapter(r.surah).verses) return restOfPage(r.surah, goodTo + 1);
  return r.surah < 114 ? restOfPage(r.surah + 1, 1) : r;
}
