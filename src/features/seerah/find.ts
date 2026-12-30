/**
 * Searching books. Text is compared in a plain form: without vowels, with the forms of a letter that
 * are written for one another made one (as normalizeArabic does), and with single spaces for all
 * that is not a letter or a digit. Written as one pass over the characters: a search goes over some
 * twenty million of them.
 */
const SKIP = 0;
const SPACE = 32;
/** What each character of the Arabic block becomes. */
const ARABIC = (() => {
  const m = new Uint16Array(0x100).fill(SPACE);
  for (let c = 0x621; c <= 0x64a; c++) m[c - 0x600] = c;
  const to = (from: string, x: string) => { for (const f of from) m[f.charCodeAt(0) - 0x600] = x ? x.charCodeAt(0) : SKIP; };
  to('آأإٱٲٳ', 'ا'); to('ى\u06CCئ', 'ي'); to('ة', 'ه'); to('ؤ', 'و'); to('\u06A9', 'ك');
  to('ءـ', '');
  for (const [a, b] of [[0x610, 0x61a], [0x64b, 0x65f], [0x670, 0x670], [0x6d6, 0x6ed]]) for (let c = a; c <= b; c++) m[c - 0x600] = SKIP;
  for (let c = 0x660; c <= 0x669; c++) m[c - 0x600] = c - 0x660 + 48; // digits
  for (let c = 0x679; c <= 0x6d3; c++) if (m[c - 0x600] === SPACE && c !== 0x6d4) m[c - 0x600] = c; // letters of other languages
  return m;
})();

const LATIN = new Map<number, number>();
/** A letter of another script: small, without accents. */
function other(c: number): number {
  let x = LATIN.get(c);
  if (x === undefined) {
    const s = String.fromCharCode(c).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
    x = /^[\p{L}\p{N}]/u.test(s) ? s.charCodeAt(0) : /\p{M}|[\u200b-\u200f\u202a-\u202e\ufeff'’]/u.test(String.fromCharCode(c)) ? SKIP : SPACE;
    LATIN.set(c, x);
  }
  return x;
}

let buf = new Uint16Array(1 << 16);
let at = new Uint32Array(0);

/** The plain form; with `where`, `at` gets the place in the text of each of its characters. */
function run(text: string, where: boolean): string {
  if (buf.length < text.length) buf = new Uint16Array(text.length * 2);
  if (where && at.length < text.length) at = new Uint32Array(text.length * 2);
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const x = c >= 0x600 && c < 0x700 ? ARABIC[c - 0x600] : c === 32 ? SPACE : c >= 97 && c <= 122 ? c : other(c);
    if (x === SKIP || (x === SPACE && (n === 0 || buf[n - 1] === SPACE))) continue;
    if (where) at[n] = i;
    buf[n++] = x;
  }
  if (n && buf[n - 1] === SPACE) n--;
  let s = '';
  for (let i = 0; i < n; i += 8192) s += String.fromCharCode.apply(null, buf.subarray(i, Math.min(n, i + 8192)) as unknown as number[]);
  return s;
}

export const plain = (text: string) => run(text, false);

/** phrase: the words as typed, one after another; all: every word, anywhere in the paragraph; any: one of them. */
export type Mode = 'phrase' | 'all' | 'any';
export interface Query { text: string; mode: Mode; /** whole words only: not «قال» in «وقال» */ whole: boolean }

/** The query made ready: what to look for in a plain text. */
export function terms(q: Query): string[] {
  const p = plain(q.text);
  if (!p) return [];
  return q.mode === 'phrase' ? [p] : [...new Set(p.split(' '))];
}

const has = (text: string, term: string, whole: boolean) => {
  if (!whole) return text.includes(term);
  for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + 1)) if ((i === 0 || text[i - 1] === ' ') && (i + term.length === text.length || text[i + term.length] === ' ')) return true;
  return false;
};

/** Whether a plain text answers the query. */
export function matches(text: string, list: string[], q: Query): boolean {
  if (!list.length) return false;
  return q.mode === 'any' ? list.some((t) => has(text, t, q.whole)) : list.every((t) => has(text, t, q.whole));
}

export interface Piece { t: string; hit?: boolean }

/** A stretch of the text around what was found, with the words found marked. */
export function excerpt(text: string, list: string[], q: Query, before = 60, length = 220): Piece[] {
  const p = run(text, true);
  const found: [number, number][] = [];
  for (const t of list) {
    for (let i = p.indexOf(t); i >= 0; i = p.indexOf(t, i + t.length)) {
      if (q.whole && !((i === 0 || p[i - 1] === ' ') && (i + t.length === p.length || p[i + t.length] === ' '))) continue;
      // to the end of the word it is in, vowels and all
      let a = at[i], b = at[i + t.length - 1] + 1;
      while (a > 0 && !/\s/.test(text[a - 1])) a--;
      while (b < text.length && !/\s/.test(text[b])) b++;
      found.push([a, b]);
    }
  }
  found.sort((x, y) => x[0] - y[0]);
  let from = Math.max(0, (found[0]?.[0] ?? 0) - before);
  while (from > 0 && !/\s/.test(text[from - 1])) from--;
  let to = Math.min(text.length, Math.max(from + length, found[0]?.[1] ?? 0));
  while (to < text.length && !/\s/.test(text[to])) to++;
  const out: Piece[] = from > 0 ? [{ t: '… ' }] : [];
  let pos = from;
  for (const [a, b] of found) {
    if (a >= to || b <= pos) continue;
    if (a > pos) out.push({ t: text.slice(pos, a) });
    out.push({ t: text.slice(Math.max(a, pos), b), hit: true });
    pos = b;
  }
  if (pos < to) out.push({ t: text.slice(pos, to) });
  if (to < text.length) out.push({ t: ' …' });
  return out;
}

/** How much of a book has been read up to a place, 0-100. */
export function readPercent(chapters: { chars: number }[], place: { chapter: number; part: number } | null | undefined): number {
  if (!place) return 0;
  const sum = (list: { chars: number }[]) => list.reduce((n, c) => n + c.chars, 0);
  const total = sum(chapters);
  const read = sum(chapters.slice(0, place.chapter)) + (chapters[place.chapter]?.chars ?? 0) * place.part;
  return total ? Math.min(100, Math.floor((read / total) * 100)) : 0;
}
