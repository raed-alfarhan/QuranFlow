/**
 * Daily hadith list (public/hadith/daily.json, built by scripts/build-hadith-data.mjs): an-Nawawi's
 * Forty, then the sayings of his Riyad as-Salihin that stand alone, each whole and checked against
 * independent copies and against al-Bukhari and Muslim.
 */
export interface Hadith {
  id: number;
  /** an-Nawawi's Forty, his Riyad as-Salihin; old: of the app's first list only, for the reviews of those who learnt it */
  set: 'forty' | 'riyad' | 'old';
  /** its number in that book */
  n: number;
  /** who recorded it, in an-Nawawi's words («رواه البخاري ومسلم») */
  s?: string;
  /** its narration in the app's copies of the two Sahihs: [chapter, paragraph] */
  at?: { b?: [number, number]; m?: [number, number] };
  /** ids it had in the first list, and whether its words were the same there (1) or cut (0) */
  was?: [number, 0 | 1][];
  /** the saying (matn), as in the source */
  t: string;
  /** narrator line, e.g. «عن أبي هريرة رضي الله عنه» */
  by: string;
  /** Sahih al-Bukhari number */
  b?: number;
  /** Sahih Muslim number (Abdul-Baqi) */
  m?: number;
}

let list: Promise<Hadith[]> | null = null;

export function loadHadiths(): Promise<Hadith[]> {
  list ??= fetch(import.meta.env.BASE_URL + 'hadith/daily.json')
    .then((r) => {
      if (!r.ok) throw new Error(`hadith: ${r.status}`);
      return r.json() as Promise<{ hadiths: Hadith[] }>;
    })
    .then((j) => j.hadiths)
    .catch((e) => {
      list = null;
      throw e;
    });
  return list;
}

/** Arabic words of the saying, for the hide-and-recall practice. */
export const words = (t: string) => t.split(/\s+/).filter(Boolean);

/** First letter of a word with its marks (the cue shown at the "first letters" level). */
export function firstLetter(w: string): string {
  const m = w.match(/^[\u0621-\u064A\u0671](?:[\u064B-\u065F\u0670\u06D6-\u06ED])*/);
  return m ? m[0] : w.slice(0, 1);
}
