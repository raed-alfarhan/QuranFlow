/**
 * The adhkar bundled with the app (public/adhkar.json, built by scripts/build-adhkar-data.mjs:
 * every text is checked word for word against the hadith it cites and copied from it).
 */
export type AdhkarCategory = 'morning' | 'evening' | 'prayer' | 'sleep' | 'waking' | 'daily' | 'distress' | 'tasbih';
export type SourceBook = 'bukhari' | 'muslim' | 'abudawud' | 'tirmidhi' | 'nasai' | 'ibnmajah' | 'nasai-kubra';

export interface Dhikr {
  id: string;
  cat: AdhkarCategory;
  /** times to say it */
  c: number;
  src: [SourceBook, number];
  /** the words (absent for Quran items) */
  t?: string;
  /** Quran text: [surah, fromAyah, toAyah] */
  q?: [number, number, number];
  /** its virtue, in the words of the hadith */
  v?: string;
  vsrc?: [SourceBook, number];
  /** outside al-Bukhari and Muslim: al-Albani's grading (tirmidhi: hasan by at-Tirmidhi; weak: the scholars differ) */
  g?: 'sahih' | 'hasan' | 'tirmidhi' | 'weak';
  /** the sources give no number: `c` is only a round to count by */
  free?: 1;
  /** when to say it (UI string suffix) */
  note?: string;
}

export interface AdhkarData {
  categories: { id: AdhkarCategory; icon: string }[];
  items: Dhikr[];
}

let data: Promise<AdhkarData> | null = null;

export function loadAdhkar(): Promise<AdhkarData> {
  data ??= fetch(import.meta.env.BASE_URL + 'adhkar.json')
    .then((r) => {
      if (!r.ok) throw new Error(`adhkar: ${r.status}`);
      return r.json() as Promise<AdhkarData>;
    })
    .catch((e) => {
      data = null;
      throw e;
    });
  return data;
}

/** Morning from dawn until mid-afternoon, evening from then until dawn (a guide, not prayer times). */
export function currentTimeCategory(now = new Date()): 'morning' | 'evening' {
  const h = now.getHours();
  return h >= 3 && h < 15 ? 'morning' : 'evening';
}
