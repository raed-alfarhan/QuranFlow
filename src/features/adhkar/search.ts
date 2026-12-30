/**
 * Search across all the adhkar: their words, their virtues, and the Quran passages among them (in the
 * imla'i text of those ayahs), whatever the vowels, hamza seats or alef forms of the query.
 */
import { loadSearchText } from '../../quran/data';
import { normalizeArabic } from '../../quran/normalize';
import { loadAdhkar, type Dhikr } from './data';

export interface AdhkarHit {
  d: Dhikr;
  /** the matching text (the dhikr, its virtue, or the Quran passage) */
  snippet: string;
}

let index: Promise<{ d: Dhikr; parts: { raw: string; norm: string }[] }[]> | null = null;

function buildIndex() {
  index ??= Promise.all([loadAdhkar(), loadSearchText()]).then(([data, quran]) =>
    data.items.map((d) => {
      const raw: string[] = [];
      if (d.t) raw.push(d.t);
      if (d.q) {
        const [s, from, to] = d.q;
        const ayahs: string[] = [];
        for (let a = from; a <= to; a++) ayahs.push(quran[`${s}:${a}`] ?? '');
        raw.push(ayahs.join(' '));
      }
      if (d.v) raw.push(d.v);
      return { d, parts: raw.map((r) => ({ raw: r, norm: ' ' + normalizeArabic(r) + ' ' })) };
    }),
  );
  index.catch(() => (index = null));
  return index;
}

export async function searchAdhkar(query: string): Promise<AdhkarHit[]> {
  const q = normalizeArabic(query);
  if (q.length < 2) return [];
  const idx = await buildIndex();
  const whole = ' ' + q + ' ';
  const exact: AdhkarHit[] = [], partial: AdhkarHit[] = [];
  for (const { d, parts } of idx) {
    const w = parts.find((p) => p.norm.includes(whole));
    if (w) { exact.push({ d, snippet: w.raw }); continue; }
    const p = parts.find((x) => x.norm.includes(q));
    if (p) partial.push({ d, snippet: p.raw });
  }
  return exact.concat(partial);
}
