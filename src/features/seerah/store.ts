/**
 * The library of the Seerah tab.
 *  - The app's own books: public/books (see scripts/build-books.mjs), read from there as they are.
 *  - The user's books, from a file (EPUB or text): kept in the database, chapter by chapter. Among them
 *    ar-Raheeq al-Makhtum, which is under copyright and so does not come with the app; unless it is
 *    built with public/seerah/raheeq.epub, once the rights holder allows that.
 * And, for all of them, the place reached in each and the bookmarks.
 */
import { create } from 'zustand';
import { db } from '../../services/db';
import { BookError, decodeText, pack, parseText, unpack, type Block, type Book, type PackedBlock } from './book';
import { parseEpub } from './epub';
import { plain } from './find';

export interface ChapterInfo { title: string; part?: string; /** length of the text, for progress */ chars: number }
export interface BookInfo {
  id: string;
  kind: 'seerah' | 'hadith' | 'own';
  title: string;
  author: string;
  /** year of the author's death (AH) */
  died?: number | null;
  /** 'partial': only a part of the book has come down to us */
  note?: 'partial';
  source?: { name: string; url: string; licence: string };
  /** came with the app from a file: not the user's to remove */
  bundled?: boolean;
  chapters: ChapterInfo[];
}
/** The place reached: chapter, its first block on screen, how far down the chapter (0-1), and when. */
export interface Place { chapter: number; block: number; part: number; at: number }
export interface Bookmark { book: string; chapter: number; block: number; /** the paragraph's first words */ text: string; at: number }

interface Library {
  loaded: boolean;
  books: BookInfo[];
  places: Record<string, Place>;
  marks: Bookmark[];
  load: () => Promise<void>;
  /** `id`: the user's book to put this one in the place of */
  importFile: (file: File, as?: { raheeq?: boolean; replace?: string }) => Promise<BookInfo>;
  remove: (id: string) => Promise<void>;
  setPlace: (book: string, p: Omit<Place, 'at'>) => void;
  /** true when the bookmark was added */
  toggleMark: (m: Omit<Bookmark, 'at'>) => boolean;
}

const RAHEEQ = 'الرحيق المختوم';
/** Whether a book of the user's is ar-Raheeq al-Makhtum, by its title. */
export const isRaheeq = (b: BookInfo) => b.kind === 'own' && plain(b.title).includes(plain('الرحيق'));

const isZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b;
const chapterKey = (id: string, i: number) => `${id}:${i}`;

async function parse(bytes: Uint8Array, name: string): Promise<Book> {
  const book = isZip(bytes) ? await parseEpub(bytes) : parsePlain(bytes, name);
  if (!book.chapters.length) throw new BookError('empty');
  return { ...book, title: book.title || name };
}

function parsePlain(bytes: Uint8Array, name: string): Book {
  // a PDF, an old Word file, a picture…: not text (UTF-16 text has zero bytes too, but starts with its mark)
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  const pdf = [0x25, 0x50, 0x44, 0x46].every((b, i) => bytes[i] === b);
  if (pdf || (!utf16 && bytes.subarray(0, 4096).includes(0))) throw new BookError('format');
  return parseText(decodeText(bytes), name);
}

async function drop(which: (key: string) => boolean) {
  for (const k of await db.keys('seerah')) if (which(k)) await db.del('seerah', k);
}

/** Saves a book of the user's: its chapters first, so that one listed is one that is all there. */
async function keep(book: Book, id: string, bundled: boolean): Promise<BookInfo> {
  const info: BookInfo = {
    id, kind: 'own', title: book.title, author: book.author, ...(bundled ? { bundled } : {}),
    chapters: book.chapters.map((c) => ({ title: c.title, ...(c.part ? { part: c.part } : {}), chars: c.blocks.reduce((n, b) => n + b.t.length, 0) })),
  };
  try {
    for (const [i, c] of book.chapters.entries()) await db.set('seerah', chapterKey(id, i), c.blocks.map(pack));
  } catch (e) {
    await drop((k) => k.startsWith(id + ':')).catch(() => undefined);
    throw e;
  }
  return info;
}

const newId = () => 'own-' + Date.now().toString(36);

async function bundledRaheeq(): Promise<BookInfo | null> {
  try {
    const r = await fetch(import.meta.env.BASE_URL + 'seerah/raheeq.epub');
    if (!r.ok) return null;
    const bytes = new Uint8Array(await r.arrayBuffer());
    // (a server may answer a missing file with the app's own page)
    return isZip(bytes) ? await keep(await parse(bytes, RAHEEQ), newId(), true) : null;
  } catch {
    return null;
  }
}

/** The one book the tab had at first ('book', 'place'), as a book of the library. */
async function firstVersion(): Promise<{ book: BookInfo; place?: Place } | null> {
  const old = await db.get<Omit<BookInfo, 'kind'>>('seerah', 'book');
  if (!old) return null;
  const place = await db.get<Omit<Place, 'at'>>('seerah', 'place');
  return { book: { ...old, title: old.title || RAHEEQ, kind: 'own' }, ...(place ? { place: { ...place, at: Date.now() } } : {}) };
}

/**
 * Muslim was completed with narrations that its first copy lacked: a bookmark made before that is moved
 * to where its paragraph is now (its first words are kept with it).
 */
async function followText(marks: Bookmark[]): Promise<Bookmark[]> {
  if (await db.get('seerah', 'muslim2')) return marks;
  let moved = marks;
  if (marks.some((m) => m.book === 'muslim')) {
    const book = await openBook('muslim');
    moved = marks.map((m) => {
      if (m.book !== 'muslim') return m;
      const block = (book[m.chapter] ?? []).findIndex((b, i) => i >= m.block && unpack(b).t.startsWith(m.text));
      return block < 0 ? m : { ...m, block };
    });
    await db.set('seerah', 'marks', moved);
  }
  await db.set('seerah', 'muslim2', true);
  return moved;
}

let loading: Promise<void> | null = null;
let placeTimer: ReturnType<typeof setTimeout> | undefined;
const own = (books: BookInfo[]) => books.filter((b) => b.kind === 'own');

export const useLibrary = create<Library>((set, get) => {
  const saveOwn = () => db.set('seerah', 'own', own(get().books));
  return {
    loaded: false,
    books: [],
    places: {},
    marks: [],
    load() {
      loading ??= (async () => {
        const [index, saved, places, marks] = await Promise.all([
          fetch(import.meta.env.BASE_URL + 'books/index.json').then((r) => { if (!r.ok) throw new Error('books'); return r.json() as Promise<BookInfo[]>; }),
          db.get<BookInfo[]>('seerah', 'own'),
          db.get<Record<string, Place>>('seerah', 'places'),
          db.get<Bookmark[]>('seerah', 'marks'),
        ]);
        const mine = saved ?? [];
        const at = places ?? {};
        if (!saved) {
          const old = await firstVersion();
          if (old) { mine.push(old.book); if (old.place) at[old.book.id] = old.place; }
        }
        const had = mine.length;
        if (!mine.some(isRaheeq)) { const b = await bundledRaheeq(); if (b) mine.push({ ...b, title: RAHEEQ }); }
        set({ loaded: true, books: [...index, ...mine], places: at, marks: await followText(marks ?? []).catch(() => marks ?? []) });
        if (!saved && had) { await saveOwn(); await db.set('seerah', 'places', at); await db.del('seerah', 'book'); await db.del('seerah', 'place'); }
        else if (mine.length > had) await saveOwn();
      })().catch((e) => { loading = null; throw e; });
      return loading;
    },
    async importFile(file, as = {}) {
      const book = await parse(new Uint8Array(await file.arrayBuffer()), file.name.replace(/\.[^.]+$/, ''));
      const info = await keep(book, newId(), false);
      if (as.raheeq && !isRaheeq(info)) info.title = RAHEEQ;
      if (as.replace) await get().remove(as.replace);
      set({ books: [...get().books, info] });
      await saveOwn();
      return info;
    },
    async remove(id) {
      const { [id]: _, ...places } = get().places;
      set({ books: get().books.filter((b) => b.id !== id), places, marks: get().marks.filter((m) => m.book !== id) });
      clearTimeout(placeTimer);
      await saveOwn();
      await db.set('seerah', 'places', get().places);
      await db.set('seerah', 'marks', get().marks);
      await drop((k) => k.startsWith(id + ':'));
    },
    setPlace(book, p) {
      set({ places: { ...get().places, [book]: { ...p, at: Date.now() } } });
      clearTimeout(placeTimer);
      placeTimer = setTimeout(() => void db.set('seerah', 'places', get().places), 400);
    },
    toggleMark(m) {
      const same = (x: Bookmark) => x.book === m.book && x.chapter === m.chapter && x.block === m.block;
      const had = get().marks.some(same);
      set({ marks: had ? get().marks.filter((x) => !same(x)) : [{ ...m, at: Date.now() }, ...get().marks] });
      void db.set('seerah', 'marks', get().marks);
      return !had;
    },
  };
});

// ---------------------------------------------------------------- the text
export const bookUrl = (id: string) => new URL(`${import.meta.env.BASE_URL}books/${id}.json`, location.href.split('#')[0]).href;

/** The app's books opened last: one is some megabytes, so only two are kept. */
const opened = new Map<string, Promise<PackedBlock[][]>>();
function openBook(id: string): Promise<PackedBlock[][]> {
  let b = opened.get(id);
  opened.delete(id);
  b ??= fetch(bookUrl(id)).then((r) => { if (!r.ok) throw new Error('book ' + id); return r.json() as Promise<PackedBlock[][]>; });
  opened.set(id, b);
  b.catch(() => opened.delete(id));
  for (const k of opened.keys()) if (opened.size > 2) opened.delete(k);
  return b;
}

export async function packedChapter(book: BookInfo, i: number): Promise<PackedBlock[]> {
  // (chapters saved by the first version are plain objects)
  const c = book.kind === 'own' ? (await db.get<(PackedBlock | Block)[]>('seerah', chapterKey(book.id, i)))?.map((b) => (typeof b === 'object' && 't' in b ? pack(b) : (b as PackedBlock))) : (await openBook(book.id))[i];
  if (!c) throw new Error('missing chapter');
  return c;
}

export const chapterBlocks = async (book: BookInfo, i: number): Promise<Block[]> => (await packedChapter(book, i)).map(unpack);

/** A chapter, or the whole book, as plain text. */
export async function chapterText(book: BookInfo, i: number): Promise<string> {
  const c = book.chapters[i];
  const blocks = await chapterBlocks(book, i);
  return [...(c.part ? [c.part] : []), c.title, '', ...blocks.map((b) => (b.n ? `${b.n} - ${b.t}` : b.t))].join('\n');
}

export async function bookText(book: BookInfo): Promise<string> {
  const parts = [[book.title, book.author, ...(book.source ? [`${book.source.name} (${book.source.licence}): ${decodeURI(book.source.url)}`] : [])].filter(Boolean).join('\n')];
  for (let i = 0; i < book.chapters.length; i++) parts.push(await chapterText(book, i));
  return parts.join('\n\n\n');
}
