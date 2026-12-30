import { useEffect, useState } from 'react';
import { terms, type Query } from './find';
import type { Ask, Hit, SearchBook, Tell } from './search.worker';
import { bookUrl, packedChapter, type BookInfo } from './store';

let worker: Worker | null = null;
let run = 0;

/** The books' plain texts take memory: given back when the tab is left. */
export function closeSearch() {
  worker?.terminate();
  worker = null;
}

export interface BookHits { book: string; total: number; hits: Hit[] }
export interface Results { books: BookHits[]; done: boolean; failed: boolean }

async function toSearch(b: BookInfo): Promise<SearchBook> {
  const titles = b.chapters.map((c) => c.title);
  if (b.kind !== 'own') return { id: b.id, titles, url: bookUrl(b.id) };
  return { id: b.id, titles, chapters: await Promise.all(titles.map((_, i) => packedChapter(b, i))) };
}

/** Searches the books as the query changes; results come book by book. null: nothing to search for yet. */
export function useSearch(books: BookInfo[], query: Query, perBook: number): Results | null {
  const [res, setRes] = useState<Results | null>(null);
  const { text, mode, whole } = query;
  useEffect(() => {
    if (terms({ text, mode, whole }).join('').length < 2) { setRes(null); return; }
    const mine = ++run;
    const w = (worker ??= new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' }));
    const on = ({ data }: MessageEvent<Tell>) => {
      if (data.run !== mine) return;
      setRes((r) => {
        const now = r ?? { books: [], done: false, failed: false };
        if (data.type === 'done') return { ...now, done: true };
        if (data.type === 'failed') return { ...now, failed: true };
        return data.total ? { ...now, books: [...now.books, { book: data.book, total: data.total, hits: data.hits }] } : now;
      });
    };
    const id = setTimeout(() => {
      setRes({ books: [], done: false, failed: false });
      w.addEventListener('message', on);
      void Promise.all(books.map(toSearch)).then(
        (list) => { if (mine === run) w.postMessage({ type: 'search', run: mine, books: list, query: { text, mode, whole }, perBook } satisfies Ask); },
        () => setRes({ books: [], done: true, failed: true }),
      );
    }, 300);
    return () => { clearTimeout(id); w.removeEventListener('message', on); };
  }, [books, text, mode, whole, perBook]);
  return res;
}
