/**
 * A book as the Seerah tab reads it: chapters of plain text blocks, whatever file it came from.
 * The text is kept exactly as the file has it: only markup is left out, no word is changed.
 * (Reading EPUB files is in epub.ts.)
 */
export interface Block { k: 'h' | 'p' | 'q' | 'n'; t: string; /** a hadith's number */ n?: string } // heading, paragraph, quotation, note

/** A block as it is kept: a paragraph is just its text. */
export type PackedBlock = string | [Block['k'], string, string?];
export const pack = (b: Block): PackedBlock => (b.n ? [b.k, b.t, b.n] : b.k === 'p' ? b.t : [b.k, b.t]);
export const unpack = (b: PackedBlock): Block => (typeof b === 'string' ? { k: 'p', t: b } : { k: b[0], t: b[1], ...(b[2] ? { n: b[2] } : {}) });

export interface Chapter {
  title: string;
  /** the part of the book that starts with this chapter, if one does */
  part?: string;
  blocks: Block[];
}
export interface Book { title: string; author: string; chapters: Chapter[] }

/** A place in the text where the table of contents starts an entry. */
export interface Mark { title: string; at: number }

export type BookProblem = 'format' | 'protected' | 'empty';
export class BookError extends Error {
  readonly kind: BookProblem;
  constructor(kind: BookProblem) {
    super(kind);
    this.kind = kind;
  }
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * Cuts the text into chapters at the marks. An entry with no text of its own (the title of a part,
 * just before its first chapter) names the part of the chapter that follows it.
 */
export function toChapters(blocks: Block[], marks: Mark[], bookTitle: string): Chapter[] {
  const sorted = marks
    .filter((m) => clean(m.title) && m.at >= 0 && m.at < blocks.length)
    .map((m, i) => ({ title: clean(m.title), at: m.at, i }))
    .sort((a, b) => a.at - b.at || a.i - b.i);
  const out: Chapter[] = [];
  let part = '';
  const add = (title: string, from: number, to: number) => {
    const own = blocks.slice(from, to);
    if (!own.some((b) => b.k !== 'h')) {
      part = part ? `${part} · ${title}` : title;
      return;
    }
    out.push({ title, ...(part && part !== title ? { part } : {}), blocks: dropTitle(own, title) });
    part = '';
  };
  // what comes before the first entry (a title page, a foreword): kept when it has text
  const first = sorted[0]?.at ?? blocks.length;
  if (blocks.slice(0, first).some((b) => b.k !== 'h')) add(bookTitle, 0, first);
  sorted.forEach((m, i) => add(m.title, m.at, sorted[i + 1]?.at ?? blocks.length));
  return out;
}

/** The reader shows the chapter's title itself: not twice. */
function dropTitle(blocks: Block[], title: string): Block[] {
  return blocks.length > 1 && blocks[0].k === 'h' && clean(blocks[0].t) === title ? blocks.slice(1) : blocks;
}

/** Without a table of contents: each heading starts a chapter. */
export const headingMarks = (blocks: Block[]): Mark[] => blocks.flatMap((b, at) => (b.k === 'h' ? [{ title: b.t, at }] : []));

/** With no headings either: parts of a comfortable length, named by their first words. */
export function lengthMarks(blocks: Block[], size = 12000): Mark[] {
  const marks: Mark[] = [];
  let n = size;
  blocks.forEach((b, at) => {
    if (n >= size) {
      const words = clean(b.t).split(' ');
      marks.push({ title: words.slice(0, 7).join(' ') + (words.length > 7 ? '…' : ''), at });
      n = 0;
    }
    n += b.t.length;
  });
  return marks;
}

// ---------------------------------------------------------------- plain text files
/** UTF-8 or UTF-16, else the old Arabic Windows encoding. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1256').decode(bytes);
  }
}

const HASH = /^#{1,6}[\s|]+/;
const NAMED = /^(الباب|الفصل|المبحث|المقدمة|مقدمة|الخاتمة|chapter|part)(?![\p{L}\p{M}])/iu;

export function parseText(text: string, name: string): Book {
  const blocks: Block[] = text
    .split(/\r\n?|\n/)
    .map((l) => l.trim())
    .map((l): Block => {
      if (HASH.test(l)) return { k: 'h', t: l.replace(HASH, '').trim() };
      if (l.length <= 80 && !/[.،,؛;]$/.test(l) && NAMED.test(l)) return { k: 'h', t: l };
      return { k: 'p', t: l };
    })
    .filter((b) => b.t);
  if (!blocks.some((b) => b.k === 'p')) throw new BookError('empty');
  const marks = headingMarks(blocks);
  return { title: name, author: '', chapters: toChapters(blocks, marks.length ? marks : lengthMarks(blocks), name) };
}
