/**
 * Searches the library away from the screen's thread. The plain form of a book is made on the first
 * search and kept, so that the next ones take a moment.
 */
import { excerpt, matches, plain, terms, type Piece, type Query } from './find';
import type { PackedBlock } from './book';

export interface SearchBook {
  id: string;
  titles: string[];
  /** the app's own books: where the file is; the user's: the text itself */
  url?: string;
  chapters?: PackedBlock[][];
}
export type Ask = { type: 'search'; run: number; books: SearchBook[]; query: Query; perBook: number };
export interface Hit { book: string; chapter: number; /** null: the chapter's title */ block: number | null; n?: string; pieces: Piece[] }
export type Tell = { type: 'book'; run: number; book: string; total: number; hits: Hit[] } | { type: 'failed'; run: number; book: string } | { type: 'done'; run: number };

const kept = new Map<string, { text: PackedBlock[][]; plain: string[][]; titles: string[] }>();
const post = (m: Tell) => (self as unknown as { postMessage: (m: Tell) => void }).postMessage(m);
const textOf = (b: PackedBlock) => (typeof b === 'string' ? b : b[1]);
let latest = 0;

async function open(b: SearchBook) {
  let k = kept.get(b.id);
  if (!k) {
    const text = b.chapters ?? ((await (await fetch(b.url!)).json()) as PackedBlock[][]);
    k = { text, plain: text.map((c) => c.map((x) => plain(textOf(x)))), titles: b.titles.map(plain) };
    kept.set(b.id, k);
  }
  return k;
}

async function search({ run, books, query, perBook }: Ask) {
  const list = terms(query);
  for (const b of books) {
    // (let a newer search in)
    await new Promise((r) => setTimeout(r, 0));
    if (run !== latest) return;
    try {
      const k = await open(b);
      const hits: Hit[] = [];
      let total = 0;
      k.plain.forEach((c, chapter) => {
        if (matches(k.titles[chapter], list, query) && ++total <= perBook) hits.push({ book: b.id, chapter, block: null, pieces: excerpt(b.titles[chapter], list, query) });
        c.forEach((p, block) => {
          if (!matches(p, list, query) || ++total > perBook) return;
          const x = k.text[chapter][block];
          hits.push({ book: b.id, chapter, block, ...(typeof x !== 'string' && x[2] ? { n: x[2] } : {}), pieces: excerpt(textOf(x), list, query) });
        });
      });
      post({ type: 'book', run, book: b.id, total, hits });
    } catch (e) {
      console.error(e);
      post({ type: 'failed', run, book: b.id });
    }
  }
  post({ type: 'done', run });
}

self.onmessage = (e: MessageEvent<Ask>) => {
  latest = e.data.run;
  void search(e.data);
};
